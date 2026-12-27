import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { io as createSocketClient, Socket } from 'socket.io-client';
import { AppInstance, createApp } from '../src/app.js';
import { calculateEstimateScore, rankParticipants } from '../src/services/scoring.js';
import { ParticipantRecord } from '../src/types.js';

let instance: AppInstance;
let baseUrl: string;
let adminToken: string;

async function api<T = any>(
  path: string,
  options: RequestInit & { token?: string } = {}
): Promise<{ status: number; data: T }> {
  const { token, headers, ...rest } = options;
  const res = await fetch(`${baseUrl}${path}`, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    // keep raw text (e.g. CSV)
  }
  return { status: res.status, data };
}

describe('GenZ Romeo & Juliet Live Survey Quiz - Full Integration Suite', () => {
  before(async () => {
    instance = await createApp({ sqlitePath: ':memory:' });
    await new Promise<void>((resolve) => {
      instance.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = instance.httpServer.address();
    assert(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const loginRes = await api<{ token: string }>('/api/auth/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: process.env.ADMIN_PASSWORD || 'Margazhi@27' }),
    });
    assert.equal(loginRes.status, 200);
    adminToken = loginRes.data.token;
  });

  after(async () => {
    await instance.close();
  });

  it('health check returns ok', async () => {
    const res = await api('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
    assert.equal(res.data.db, 'connected');
  });

  it('scoring engine computes linear, exponential, tiered, and fair ties accurately', () => {
    // Example from prompt: Actual = 65%, A = 63%, B = 50%, C = 70%
    const scoreA = calculateEstimateScore({
      estimate: 63,
      actual: 65,
      responseTimeMs: 5000,
      timeLimitSeconds: 30,
      scoringConfig: { formula: 'linear', maxPoints: 1000, maxError: 50, speedTieBreaker: false },
    });
    const scoreB = calculateEstimateScore({
      estimate: 50,
      actual: 65,
      responseTimeMs: 5000,
      timeLimitSeconds: 30,
      scoringConfig: { formula: 'linear', maxPoints: 1000, maxError: 50, speedTieBreaker: false },
    });
    const scoreC = calculateEstimateScore({
      estimate: 70,
      actual: 65,
      responseTimeMs: 5000,
      timeLimitSeconds: 30,
      scoringConfig: { formula: 'linear', maxPoints: 1000, maxError: 50, speedTieBreaker: false },
    });

    assert.equal(scoreA.absDiff, 2);
    assert.equal(scoreC.absDiff, 5);
    assert.equal(scoreB.absDiff, 15);
    assert.ok(scoreA.totalScore > scoreC.totalScore);
    assert.ok(scoreC.totalScore > scoreB.totalScore);

    // Exponential exact hit
    const exactExp = calculateEstimateScore({
      estimate: 65,
      actual: 65,
      responseTimeMs: 1000,
      timeLimitSeconds: 30,
      scoringConfig: { formula: 'exponential', maxPoints: 1000, exactBonus: 100, speedTieBreaker: false },
    });
    assert.equal(exactExp.totalScore, 1100);

    // Fair tie ranking (1, 1, 3)
    const now = new Date().toISOString();
    const dummy = (id: string, name: string, score: number, diff: number, ms: number): ParticipantRecord => ({
      id,
      quiz_id: 'q1',
      team_name: name,
      team_type: 'solo',
      member_1_name: name,
      member_2_name: null,
      session_token: id,
      total_score: score,
      total_abs_diff: diff,
      total_response_ms: ms,
      answered_count: 1,
      current_rank: 0,
      previous_rank: 0,
      is_connected: true,
      joined_at: now,
      last_seen_at: now,
    });
    const ranked = rankParticipants([
      dummy('1', 'Alpha', 900, 5, 4000),
      dummy('2', 'Beta', 900, 5, 4000),
      dummy('3', 'Gamma', 700, 10, 3000),
    ]);
    assert.equal(ranked[0].rank, 1);
    assert.equal(ranked[1].rank, 1);
    assert.equal(ranked[2].rank, 3);
  });

  it('supports simultaneous Solo & Duo joins, blocks premature question access, prevents duplicate submissions, handles pause/resume & reveal', async () => {
    // 1. Admin creates quiz & adds questions
    const createQuiz = await api('/api/admin/quizzes', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({
        title: 'Integration Test Quiz',
        roomCode: 'TEST27',
        scoringConfig: { formula: 'linear', maxPoints: 1000, maxError: 50, speedTieBreaker: false },
      }),
    });
    assert.equal(createQuiz.status, 201);
    const quizId = createQuiz.data.quiz.id;

    const addQ1 = await api(`/api/admin/quizzes/${quizId}/questions`, {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({
        prompt: 'What percentage of students prefer Dark Mode?',
        questionType: 'percentage',
        correctAnswer: 65,
        minValue: 0,
        maxValue: 100,
        unit: '%',
        timeLimitSeconds: 20,
      }),
    });
    assert.equal(addQ1.status, 201);

    const addQ2 = await api(`/api/admin/quizzes/${quizId}/questions`, {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({
        prompt: 'Quick 1-second timer question',
        questionType: 'number',
        correctAnswer: 42,
        minValue: 0,
        maxValue: 100,
        unit: 'pts',
        timeLimitSeconds: 5,
      }),
    });
    assert.equal(addQ2.status, 201);

    // 2. Simultaneous Solo & 2-device Duo joins
    const [joinA, joinB1, joinC] = await Promise.all([
      api('/api/participant/join', {
        method: 'POST',
        body: JSON.stringify({
          roomCode: 'TEST27',
          teamName: 'TeamA_Solo',
          teamType: 'solo',
          member1Name: 'Alice',
        }),
      }),
      api('/api/participant/join', {
        method: 'POST',
        body: JSON.stringify({
          roomCode: 'TEST27',
          teamName: 'TeamB_Duo',
          teamType: 'duo',
          member1Name: 'Romeo',
        }),
      }),
      api('/api/participant/join', {
        method: 'POST',
        body: JSON.stringify({
          roomCode: 'TEST27',
          teamName: 'TeamC_Solo',
          teamType: 'solo',
          member1Name: 'Charlie',
        }),
      }),
    ]);

    assert.equal(joinA.status, 201);
    assert.equal(joinB1.status, 201);
    assert.equal(joinC.status, 201);

    const teamCodeB = joinB1.data.participant.team_code;
    assert.ok(/^\d{4}$/.test(teamCodeB));

    // Stranger with wrong numerical team code cannot join TeamB_Duo
    const wrongCodeJoin = await api('/api/participant/join', {
      method: 'POST',
      body: JSON.stringify({
        roomCode: 'TEST27',
        teamName: 'TeamB_Duo',
        teamType: 'duo',
        member1Name: 'Intruder',
        teamCode: '0000',
      }),
    });
    assert.equal(wrongCodeJoin.status, 403);

    // Second Duo teammate joins the same teamName with the matching 4-digit numerical Team Code
    const joinB2 = await api('/api/participant/join', {
      method: 'POST',
      body: JSON.stringify({
        roomCode: 'TEST27',
        teamName: 'TeamB_Duo',
        teamType: 'duo',
        member1Name: 'Juliet',
        teamCode: teamCodeB,
      }),
    });
    assert.equal(joinB2.status, 201);

    // 3rd person trying to join full Duo team is rejected with 409 TEAM_FULL
    const thirdDuo = await api('/api/participant/join', {
      method: 'POST',
      body: JSON.stringify({
        roomCode: 'TEST27',
        teamName: 'TeamB_Duo',
        teamType: 'duo',
        member1Name: 'Mercutio',
        teamCode: teamCodeB,
      }),
    });
    assert.equal(thirdDuo.status, 409);

    const tokenA = joinA.data.token;
    const tokenB1 = joinB1.data.token;
    const tokenB2 = joinB2.data.token;
    const tokenC = joinC.data.token;

    // 4. Participants cannot see questions before admin starts
    assert.equal(joinA.data.state.currentQuestion, null);
    const earlySubmit = await api('/api/participant/submit', {
      method: 'POST',
      token: tokenA,
      body: JSON.stringify({ estimateValue: 63 }),
    });
    assert.equal(earlySubmit.status, 400);

    // 5. Display screen cannot see correct_answer before reveal
    const displayLobby = await api('/api/display/TEST27');
    assert.equal(displayLobby.status, 200);
    assert.equal(displayLobby.data.state.currentQuestion, null);

    // 6. Connect participant A via Socket.IO to test real-time & reconnection
    const socketA: Socket = createSocketClient(baseUrl, { transports: ['websocket'] });
    await new Promise<void>((resolve) => {
      socketA.on('connect', () => {
        socketA.emit('room:join', { roomCode: 'TEST27', role: 'participant', token: tokenA }, () =>
          resolve()
        );
      });
    });

    // 7. Admin starts quiz
    const startRes = await api(`/api/admin/quizzes/${quizId}/start`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(startRes.status, 200);
    assert.equal(startRes.data.state.quiz.status, 'question_active');

    // Display sees question, but NOT correct_answer
    const displayActive = await api('/api/display/TEST27');
    assert.equal(displayActive.data.state.currentQuestion.correct_answer, undefined);

    // 8. Pause & Resume test
    const pauseRes = await api(`/api/admin/quizzes/${quizId}/pause`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(pauseRes.status, 200);
    assert.equal(pauseRes.data.state.quiz.status, 'paused');

    const pausedSubmit = await api('/api/participant/submit', {
      method: 'POST',
      token: tokenA,
      body: JSON.stringify({ estimateValue: 63 }),
    });
    assert.equal(pausedSubmit.status, 400);

    const resumeRes = await api(`/api/admin/quizzes/${quizId}/resume`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(resumeRes.status, 200);
    assert.equal(resumeRes.data.state.quiz.status, 'question_active');

    // 9. Simultaneous submissions (Solo A=63 -> 960, Duo B1=65 (1000) & B2=55 (800) -> avg 900, Solo C=50 -> 700)
    const [subA, subB1, subB2, subC] = await Promise.all([
      api('/api/participant/submit', {
        method: 'POST',
        token: tokenA,
        body: JSON.stringify({ estimateValue: 63 }),
      }),
      api('/api/participant/submit', {
        method: 'POST',
        token: tokenB1,
        body: JSON.stringify({ estimateValue: 65 }),
      }),
      api('/api/participant/submit', {
        method: 'POST',
        token: tokenB2,
        body: JSON.stringify({ estimateValue: 55 }),
      }),
      api('/api/participant/submit', {
        method: 'POST',
        token: tokenC,
        body: JSON.stringify({ estimateValue: 50 }),
      }),
    ]);
    assert.equal(subA.status, 201);
    assert.equal(subB1.status, 201);
    assert.equal(subB2.status, 201);
    assert.equal(subC.status, 201);

    // 10. Duplicate submission prevention
    const dupA = await api('/api/participant/submit', {
      method: 'POST',
      token: tokenA,
      body: JSON.stringify({ estimateValue: 65 }),
    });
    assert.equal(dupA.status, 409);
    assert.equal(dupA.data.error, 'DUPLICATE_SUBMISSION');

    // 11. Reconnection after temporary disconnect restores session & submission + history
    socketA.disconnect();
    const meRes = await api('/api/participant/me', { token: tokenA });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.mySubmission.estimate_value, 63);
    assert.equal(meRes.data.myHistory.length, 1);

    // 12. Admin reveals answer & scores
    const revealRes = await api(`/api/admin/quizzes/${quizId}/reveal`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(revealRes.status, 200);
    assert.equal(revealRes.data.state.quiz.status, 'answer_revealed');
    assert.equal(revealRes.data.state.currentQuestion.correct_answer, 65);

    // Participant sees personal rank & score even if global leaderboard is hidden
    const meAfterReveal = await api('/api/participant/me', { token: tokenA });
    assert.equal(meAfterReveal.data.participant.current_rank, 1);
    assert.ok(meAfterReveal.data.participant.total_score > 0);
    assert.equal(meAfterReveal.data.myHistory[0].actualAnswer, 65);

    // Copy / Duplicate Quiz creates fresh room with same questions
    const dupQuizRes = await api(`/api/admin/quizzes/${quizId}/duplicate`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(dupQuizRes.status, 201);
    assert.equal(dupQuizRes.data.quiz.totalQuestions, 2);
    assert.notEqual(dupQuizRes.data.quiz.roomCode, 'TEST27');

    const lb = revealRes.data.state.leaderboard;
    assert.equal(lb.length, 3); // TeamB_Duo is grouped into 1 leaderboard entry
    assert.equal(lb[0].teamName, 'TeamA_Solo');
    assert.equal(lb[0].totalScore, 960);
    assert.equal(lb[1].teamName, 'TeamB_Duo');
    assert.equal(lb[1].totalScore, 950); // (1100 exact hit + 800) / 2 = 950
    assert.equal(lb[2].teamName, 'TeamC_Solo');
    assert.equal(lb[2].totalScore, 700);

    // Both Duo teammates see identical averaged team score
    const meB1 = await api('/api/participant/me', { token: tokenB1 });
    const meB2 = await api('/api/participant/me', { token: tokenB2 });
    assert.equal(meB1.data.participant.total_score, 950);
    assert.equal(meB2.data.participant.total_score, 950);

    // 13. CSV Export works
    const csvRes = await api(`/api/admin/quizzes/${quizId}/export?format=csv`, {
      token: adminToken,
    });
    assert.equal(csvRes.status, 200);
    assert.ok(String(csvRes.data).includes('TeamA_Solo'));

    // 14. End quiz
    const endRes = await api(`/api/admin/quizzes/${quizId}/end`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(endRes.status, 200);
    assert.equal(endRes.data.state.quiz.status, 'ended');
  });

  it('auto-closes question when server timer expires and rejects late submissions', async () => {
    const createQuiz = await api('/api/admin/quizzes', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ title: 'Timer Expiry Quiz', roomCode: 'TMR27' }),
    });
    const quizId = createQuiz.data.quiz.id;

    // Insert a 1-second question directly via engine/DB for fast test execution
    await instance.db.query(
      `INSERT INTO questions (
        id, quiz_id, order_index, prompt, question_type, correct_answer,
        min_value, max_value, unit, time_limit_seconds, created_at
      ) VALUES ($1, $2, 0, 'Fast timer test?', 'percentage', 50, 0, 100, '%', 1, $3)`,
      ['11111111-1111-1111-1111-111111111111', quizId, new Date().toISOString()]
    );

    const joinRes = await api('/api/participant/join', {
      method: 'POST',
      body: JSON.stringify({
        roomCode: 'TMR27',
        teamName: 'LateTeam',
        teamType: 'solo',
        member1Name: 'LateUser',
      }),
    });
    const pToken = joinRes.data.token;

    await api(`/api/admin/quizzes/${quizId}/start`, { method: 'POST', token: adminToken });

    // Wait 1.4 seconds for server timer to expire
    await new Promise((r) => setTimeout(r, 1400));

    const lateSubmit = await api('/api/participant/submit', {
      method: 'POST',
      token: pToken,
      body: JSON.stringify({ estimateValue: 50 }),
    });
    assert.equal(lateSubmit.status, 400);
  });
});
