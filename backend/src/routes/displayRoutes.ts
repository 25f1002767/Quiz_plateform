import { Router } from 'express';
import { DatabaseAdapter } from '../db/database.js';
import { QuizEngine } from '../services/quizEngine.js';

export function createDisplayRoutes(db: DatabaseAdapter, engine: QuizEngine): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    try {
      const ok = await db.healthCheck();
      res.json({
        status: ok ? 'ok' : 'degraded',
        db: ok ? 'connected' : 'error',
        client: db.client,
        timestamp: new Date().toISOString(),
      });
    } catch (err: any) {
      res.status(503).json({
        status: 'error',
        db: 'disconnected',
        error: err.message,
        timestamp: new Date().toISOString(),
      });
    }
  });

  router.get('/display/:roomCode', async (req, res) => {
    const quiz = await engine.getQuizByRoomCode(req.params.roomCode);
    if (!quiz) {
      res.status(404).json({ error: 'ROOM_NOT_FOUND', message: 'Quiz room not found.' });
      return;
    }
    const state = await engine.buildRoomState(quiz.id, 'display');
    res.json({ state });
  });

  return router;
}
