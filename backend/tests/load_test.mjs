import { io as createSocket } from 'socket.io-client';
import { createApp } from '../dist/app.js';

const USERS = Number(process.env.USERS || 500);
const CONCURRENCY = Number(process.env.CONCURRENCY || 100);

function percentile(arr, p) {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Math.round(sorted[idx]);
}

async function runPool(items, concurrency, fn) {
  const results = [];
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

async function main() {
  const instance = await createApp({ sqlitePath: ':memory:' });
  await new Promise((resolve) => instance.httpServer.listen(0, '127.0.0.1', resolve));
  const addr = instance.httpServer.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Admin login + create quiz + add question
    const loginRes = await fetch(`${baseUrl}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: process.env.ADMIN_USERNAME || 'admin',
        password: process.env.ADMIN_PASSWORD || 'Margazhi@27',
      }),
    });
    const { token: adminToken } = await loginRes.json();

    const createRes = await fetch(`${baseUrl}/api/admin/quizzes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ title: '500-User Load Test', roomCode: 'LOAD500' }),
    });
    const { quiz } = await createRes.json();

    await fetch(`${baseUrl}/api/admin/quizzes/${quiz.id}/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        prompt: 'Load test question?',
        questionType: 'percentage',
        correctAnswer: 65,
        minValue: 0,
        maxValue: 100,
        unit: '%',
        timeLimitSeconds: 60,
      }),
    });

    // 2. Concurrent HTTP Joins + Open WebSockets
    let wsBytes = 0;
    let wsEvents = 0;
    const joinLatencies = [];
    let joinErrors = 0;

    const userIndices = Array.from({ length: USERS }, (_, i) => i);
    const sockets = [];

    const joinStart = performance.now();
    const participants = await runPool(userIndices, CONCURRENCY, async (i) => {
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}/api/participant/join`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomCode: 'LOAD500',
            teamName: `LoadTeam_${i}`,
            teamType: 'solo',
            member1Name: `User_${i}`,
          }),
        });
        joinLatencies.push(performance.now() - t0);
        if (!res.ok) {
          joinErrors++;
          return null;
        }
        const data = await res.json();

        const socket = createSocket(baseUrl, { transports: ['websocket'] });
        socket.on('quiz:state', (payload) => {
          wsEvents++;
          wsBytes += Buffer.byteLength(JSON.stringify(payload));
        });
        socket.on('quiz:counts', (payload) => {
          wsEvents++;
          wsBytes += Buffer.byteLength(JSON.stringify(payload));
        });

        await new Promise((resolve) => {
          socket.on('connect', () => {
            socket.emit('room:join', { roomCode: 'LOAD500', role: 'participant', token: data.token }, () =>
              resolve()
            );
          });
        });
        sockets.push(socket);
        return data.token;
      } catch {
        joinErrors++;
        return null;
      }
    });
    const joinTotalMs = Math.round(performance.now() - joinStart);

    // 3. Start Quiz
    const startT0 = performance.now();
    await fetch(`${baseUrl}/api/admin/quizzes/${quiz.id}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const startMs = Math.round(performance.now() - startT0);

    // 4. Concurrent Submissions
    const submitLatencies = [];
    let submitErrors = 0;
    const validTokens = participants.filter(Boolean);

    const subStart = performance.now();
    await runPool(validTokens, CONCURRENCY, async (pToken, i) => {
      const t0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}/api/participant/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pToken}` },
          body: JSON.stringify({ estimateValue: i % 101 }),
        });
        submitLatencies.push(performance.now() - t0);
        if (!res.ok) submitErrors++;
      } catch {
        submitErrors++;
      }
    });
    const submitTotalMs = Math.round(performance.now() - subStart);

    // Wait 1.2s for any final throttled counts broadcast
    await new Promise((r) => setTimeout(r, 1200));

    // 5. Reveal Answer
    const revealT0 = performance.now();
    const revealRes = await fetch(`${baseUrl}/api/admin/quizzes/${quiz.id}/reveal`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const revealMs = Math.round(performance.now() - revealT0);
    const revealData = await revealRes.json();

    await new Promise((r) => setTimeout(r, 300));

    console.log(
      JSON.stringify(
        {
          users: USERS,
          joinOk: validTokens.length,
          joinErrors,
          joinTotalMs,
          joinP95Ms: percentile(joinLatencies, 95),
          startMs,
          submitOk: validTokens.length - submitErrors,
          submitErrors,
          submitTotalMs,
          submitP95Ms: percentile(submitLatencies, 95),
          revealMs,
          wsEventsReceived: wsEvents,
          wsTrafficMB: Math.round((wsBytes / (1024 * 1024)) * 100) / 100,
          leaderboardReturnedCount: revealData.state.leaderboard.length,
        },
        null,
        2
      )
    );

    for (const s of sockets) s.disconnect();
  } finally {
    await instance.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
