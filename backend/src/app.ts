import http from 'node:http';
import cors from 'cors';
import express, { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Server as SocketIOServer } from 'socket.io';
import { config } from './config.js';
import { createDatabase, DatabaseAdapter } from './db/database.js';
import { ensureAdminAndSampleQuiz } from './db/migrate.js';
import { verifyToken } from './middleware/auth.js';
import { createAdminRoutes } from './routes/adminRoutes.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createDisplayRoutes } from './routes/displayRoutes.js';
import { createParticipantRoutes } from './routes/participantRoutes.js';
import { QuizEngine } from './services/quizEngine.js';

export interface AppInstance {
  app: express.Express;
  httpServer: http.Server;
  io: SocketIOServer;
  db: DatabaseAdapter;
  engine: QuizEngine;
  close: () => Promise<void>;
}

export async function createApp(options?: { sqlitePath?: string }): Promise<AppInstance> {
  const db = createDatabase(options?.sqlitePath);
  await db.initSchema();
  await ensureAdminAndSampleQuiz(db);

  const app = express();
  const httpServer = http.createServer(app);

  const allowedOrigins = config.corsOrigin
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  const corsOptions = {
    origin: allowedOrigins.includes('*') ? true : allowedOrigins,
    credentials: true,
  };

  const io = new SocketIOServer(httpServer, {
    cors: corsOptions,
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  const engine = new QuizEngine(db, io);

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors(corsOptions));
  app.use(express.json({ limit: '1mb' }));

  // Socket.IO connection & room synchronization
  io.on('connection', (socket) => {
    let joinedRole: 'admin' | 'participant' | 'display' | null = null;
    let joinedParticipantId: string | null = null;
    let joinedQuizId: string | null = null;

    socket.on(
      'room:join',
      async (
        payload: { roomCode: string; role: 'admin' | 'participant' | 'display'; token?: string },
        ack?: (res: { ok: boolean; error?: string; state?: unknown }) => void
      ) => {
        try {
          const roomCode = (payload.roomCode || '').trim().toUpperCase();
          const quiz = await engine.getQuizByRoomCode(roomCode);
          if (!quiz) {
            ack?.({ ok: false, error: 'ROOM_NOT_FOUND' });
            return;
          }

          if (payload.role === 'admin') {
            if (!payload.token) {
              ack?.({ ok: false, error: 'UNAUTHORIZED' });
              return;
            }
            const decoded = verifyToken(payload.token);
            if (decoded.role !== 'admin') {
              ack?.({ ok: false, error: 'FORBIDDEN' });
              return;
            }
            joinedRole = 'admin';
          } else if (payload.role === 'participant') {
            if (!payload.token) {
              ack?.({ ok: false, error: 'UNAUTHORIZED' });
              return;
            }
            const decoded = verifyToken(payload.token);
            if (decoded.role !== 'participant' || decoded.quizId !== quiz.id) {
              ack?.({ ok: false, error: 'FORBIDDEN' });
              return;
            }
            joinedRole = 'participant';
            joinedParticipantId = decoded.participantId;
            await db.query(
              'UPDATE participants SET is_connected = $1, last_seen_at = $2 WHERE id = $3',
              [true, new Date().toISOString(), decoded.participantId]
            );
          } else {
            joinedRole = 'display';
          }

          joinedQuizId = quiz.id;
          socket.join(`quiz:${quiz.room_code}:${joinedRole}`);

          const state = await engine.buildRoomState(quiz.id, joinedRole, {
            leaderboardLimit: joinedRole === 'admin' ? 100 : 50,
          });
          ack?.({ ok: true, state });
          if (joinedRole === 'participant') {
            engine.scheduleCountsBroadcast(quiz.id);
          }
        } catch {
          ack?.({ ok: false, error: 'JOIN_FAILED' });
        }
      }
    );

    socket.on('disconnect', async () => {
      if (joinedRole === 'participant' && joinedParticipantId && joinedQuizId) {
        try {
          await db.query(
            'UPDATE participants SET is_connected = $1, last_seen_at = $2 WHERE id = $3',
            [false, new Date().toISOString(), joinedParticipantId]
          );
          engine.scheduleCountsBroadcast(joinedQuizId);
        } catch {
          // ignore disconnect cleanup errors
        }
      }
    });
  });

  // REST API routes
  app.use('/api/auth', createAuthRoutes(db));
  app.use('/api/admin', createAdminRoutes(db, engine));
  app.use('/api/participant', createParticipantRoutes(db, engine));
  app.use('/api', createDisplayRoutes(db, engine));

  // Global error handler
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Error]', err);
    res.status(500).json({ error: 'INTERNAL_SERVER_ERROR', message: 'An unexpected error occurred.' });
  });

  return {
    app,
    httpServer,
    io,
    db,
    engine,
    close: async () => {
      engine.clearAllTimers();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await db.close();
    },
  };
}
