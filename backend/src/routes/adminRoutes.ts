import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { DatabaseAdapter } from '../db/database.js';
import { requireAdmin } from '../middleware/auth.js';
import { QuizEngine } from '../services/quizEngine.js';
import { normalizeScoringConfig } from '../services/scoring.js';
import { DEFAULT_SCORING_CONFIG, QuestionRecord, QuizRecord } from '../types.js';

const scoringConfigSchema = z.object({
  formula: z.enum(['linear', 'exponential', 'tiered']).optional(),
  maxPoints: z.number().min(10).max(10000).optional(),
  maxError: z.number().min(1).max(1000000).optional(),
  exactBonus: z.number().min(0).max(5000).optional(),
  decayScale: z.number().min(1).max(100000).optional(),
  speedTieBreaker: z.boolean().optional(),
  speedBonusMax: z.number().min(0).max(1000).optional(),
  tiers: z
    .array(z.object({ maxDiff: z.number().min(0), points: z.number().min(0) }))
    .optional(),
});

const createQuizSchema = z.object({
  title: z.string().min(2).max(255),
  description: z.string().max(2000).optional().default(''),
  roomCode: z
    .string()
    .min(4)
    .max(16)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  leaderboardApproved: z.boolean().optional().default(false),
  scoringConfig: scoringConfigSchema.optional(),
});

const updateQuizSchema = createQuizSchema.partial();

const questionSchema = z.object({
  prompt: z.string().min(5).max(1000),
  questionType: z.enum(['percentage', 'number']).default('percentage'),
  correctAnswer: z.number().finite(),
  minValue: z.number().finite().default(0),
  maxValue: z.number().finite().default(100),
  unit: z.string().max(32).default('%'),
  timeLimitSeconds: z.number().int().min(5).max(600).default(30),
});

const bulkQuestionsSchema = z.object({
  questions: z.array(questionSchema).min(1).max(100),
});

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'MGZ';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export function createAdminRoutes(db: DatabaseAdapter, engine: QuizEngine): Router {
  const router = Router();
  router.use(requireAdmin);

  router.get('/quizzes', async (_req, res) => {
    const quizzesRes = await db.query<QuizRecord>('SELECT * FROM quizzes ORDER BY created_at DESC');
    const result = [];
    for (const q of quizzesRes.rows) {
      const qCount = await db.query<{ count: number | string }>(
        'SELECT COUNT(*) AS count FROM questions WHERE quiz_id = $1',
        [q.id]
      );
      const pCount = await db.query<{ count: number | string }>(
        'SELECT COUNT(*) AS count FROM participants WHERE quiz_id = $1',
        [q.id]
      );
      result.push({
        id: q.id,
        title: q.title,
        description: q.description,
        roomCode: q.room_code,
        status: q.status,
        currentQuestionIndex: Number(q.current_question_index),
        leaderboardApproved: Boolean(q.leaderboard_approved),
        scoringConfig: normalizeScoringConfig(q.scoring_config as unknown as string),
        questionCount: Number(qCount.rows[0]?.count ?? 0),
        participantCount: Number(pCount.rows[0]?.count ?? 0),
        createdAt: q.created_at,
      });
    }
    res.json({ quizzes: result });
  });

  router.post('/quizzes', async (req, res) => {
    const parsed = createQuizSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      return;
    }

    const { title, description, roomCode, leaderboardApproved, scoringConfig } = parsed.data;
    const code = (roomCode || generateRoomCode()).toUpperCase();
    const existing = await engine.getQuizByRoomCode(code);
    if (existing) {
      res.status(409).json({ error: 'ROOM_CODE_EXISTS', message: `Room code ${code} is already in use.` });
      return;
    }

    const id = uuidv4();
    const now = new Date().toISOString();
    const mergedScoring = normalizeScoringConfig({
      ...DEFAULT_SCORING_CONFIG,
      ...(scoringConfig || {}),
    });
    const adminId = req.auth?.role === 'admin' ? req.auth.adminId : null;

    await db.query(
      `INSERT INTO quizzes (
        id, title, description, room_code, status, current_question_index,
        leaderboard_approved, scoring_config, created_by, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, 'lobby', -1, $5, $6, $7, $8, $9)`,
      [
        id,
        title.trim(),
        description.trim(),
        code,
        leaderboardApproved,
        JSON.stringify(mergedScoring),
        adminId,
        now,
        now,
      ]
    );

    const state = await engine.buildRoomState(id, 'admin');
    res.status(201).json({ quiz: state?.quiz, state });
  });

  router.get('/quizzes/:id', async (req, res) => {
    const state = await engine.buildRoomState(req.params.id, 'admin');
    if (!state) {
      res.status(404).json({ error: 'QUIZ_NOT_FOUND' });
      return;
    }
    const questions = await engine.getQuestions(req.params.id);
    const participants = await engine.getParticipants(req.params.id);
    res.json({ state, questions, participants });
  });

  router.patch('/quizzes/:id', async (req, res) => {
    const parsed = updateQuizSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      return;
    }
    const quiz = await engine.getQuizById(req.params.id);
    if (!quiz) {
      res.status(404).json({ error: 'QUIZ_NOT_FOUND' });
      return;
    }

    const nextScoring = parsed.data.scoringConfig
      ? normalizeScoringConfig({ ...quiz.scoring_config, ...parsed.data.scoringConfig })
      : quiz.scoring_config;

    const now = new Date().toISOString();
    await db.query(
      `UPDATE quizzes
       SET title = $1,
           description = $2,
           leaderboard_approved = $3,
           scoring_config = $4,
           updated_at = $5
       WHERE id = $6`,
      [
        parsed.data.title?.trim() ?? quiz.title,
        parsed.data.description?.trim() ?? quiz.description,
        parsed.data.leaderboardApproved ?? quiz.leaderboard_approved,
        JSON.stringify(nextScoring),
        now,
        quiz.id,
      ]
    );

    engine.invalidateQuizCache(quiz.id, quiz.room_code);
    await engine.broadcastRoomState(quiz.id);
    const state = await engine.buildRoomState(quiz.id, 'admin');
    res.json({ state });
  });

  router.delete('/quizzes/:id', async (req, res) => {
    engine.clearTimer(req.params.id);
    engine.clearCountsTimer(req.params.id);
    engine.invalidateQuizCache(req.params.id);
    await db.query('DELETE FROM quizzes WHERE id = $1', [req.params.id]);
    res.json({ deleted: true });
  });

  router.post('/quizzes/:id/duplicate', async (req, res) => {
    const source = await engine.getQuizById(req.params.id);
    if (!source) {
      res.status(404).json({ error: 'QUIZ_NOT_FOUND' });
      return;
    }

    let newCode = generateRoomCode();
    while (await engine.getQuizByRoomCode(newCode)) {
      newCode = generateRoomCode();
    }

    const newQuizId = uuidv4();
    const now = new Date().toISOString();
    const adminId = req.auth?.role === 'admin' ? req.auth.adminId : source.created_by;

    await db.query(
      `INSERT INTO quizzes (
        id, title, description, room_code, status, current_question_index,
        leaderboard_approved, scoring_config, created_by, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, 'lobby', -1, $5, $6, $7, $8, $9)`,
      [
        newQuizId,
        `${source.title} (Copy)`,
        source.description,
        newCode,
        false,
        JSON.stringify(source.scoring_config),
        adminId,
        now,
        now,
      ]
    );

    const sourceQuestions = await engine.getQuestions(source.id);
    for (const q of sourceQuestions) {
      await db.query(
        `INSERT INTO questions (
          id, quiz_id, order_index, prompt, question_type, correct_answer,
          min_value, max_value, unit, time_limit_seconds, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          uuidv4(),
          newQuizId,
          q.order_index,
          q.prompt,
          q.question_type,
          q.correct_answer,
          q.min_value,
          q.max_value,
          q.unit,
          q.time_limit_seconds,
          now,
        ]
      );
    }

    const state = await engine.buildRoomState(newQuizId, 'admin');
    res.status(201).json({ quiz: state?.quiz, state });
  });

  router.post('/quizzes/:id/questions', async (req, res) => {
    const parsed = questionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      return;
    }
    const quiz = await engine.getQuizById(req.params.id);
    if (!quiz) {
      res.status(404).json({ error: 'QUIZ_NOT_FOUND' });
      return;
    }

    const d = parsed.data;
    if (d.minValue >= d.maxValue) {
      res.status(400).json({ error: 'INVALID_RANGE', message: 'minValue must be less than maxValue.' });
      return;
    }
    if (d.correctAnswer < d.minValue || d.correctAnswer > d.maxValue) {
      res.status(400).json({
        error: 'INVALID_ANSWER',
        message: 'correctAnswer must be between minValue and maxValue.',
      });
      return;
    }

    const existing = await engine.getQuestions(quiz.id);
    const orderIndex = existing.length;
    const id = uuidv4();
    const now = new Date().toISOString();

    await db.query(
      `INSERT INTO questions (
        id, quiz_id, order_index, prompt, question_type, correct_answer,
        min_value, max_value, unit, time_limit_seconds, created_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        id,
        quiz.id,
        orderIndex,
        d.prompt.trim(),
        d.questionType,
        d.correctAnswer,
        d.minValue,
        d.maxValue,
        d.unit.trim() || (d.questionType === 'percentage' ? '%' : ''),
        d.timeLimitSeconds,
        now,
      ]
    );

    const created = await db.query<QuestionRecord>('SELECT * FROM questions WHERE id = $1', [id]);
    engine.invalidateQuizCache(quiz.id, quiz.room_code);
    await engine.broadcastRoomState(quiz.id);
    res.status(201).json({ question: created.rows[0] });
  });

  router.post('/quizzes/:id/questions/bulk', async (req, res) => {
    const parsed = bulkQuestionsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      return;
    }

    const quiz = await engine.getQuizById(req.params.id);
    if (!quiz) {
      res.status(404).json({ error: 'QUIZ_NOT_FOUND' });
      return;
    }

    const items = parsed.data.questions;
    for (let i = 0; i < items.length; i++) {
      const d = items[i];
      if (d.minValue >= d.maxValue) {
        res.status(400).json({
          error: 'INVALID_RANGE',
          message: `Question ${i + 1}: minValue must be less than maxValue.`,
        });
        return;
      }
      if (d.correctAnswer < d.minValue || d.correctAnswer > d.maxValue) {
        res.status(400).json({
          error: 'INVALID_ANSWER',
          message: `Question ${i + 1}: correctAnswer must be between ${d.minValue} and ${d.maxValue}.`,
        });
        return;
      }
    }

    const existing = await engine.getQuestions(quiz.id);
    const startOrder = existing.length;
    const now = new Date().toISOString();

    await db.transaction(async (tx) => {
      for (let i = 0; i < items.length; i++) {
        const d = items[i];
        await tx.query(
          `INSERT INTO questions (
            id, quiz_id, order_index, prompt, question_type, correct_answer,
            min_value, max_value, unit, time_limit_seconds, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            uuidv4(),
            quiz.id,
            startOrder + i,
            d.prompt.trim(),
            d.questionType,
            d.correctAnswer,
            d.minValue,
            d.maxValue,
            d.unit.trim() || (d.questionType === 'percentage' ? '%' : ''),
            d.timeLimitSeconds,
            now,
          ]
        );
      }
    });

    engine.invalidateQuizCache(quiz.id, quiz.room_code);
    await engine.broadcastRoomState(quiz.id);
    const allQuestions = await engine.getQuestions(quiz.id);
    res.status(201).json({ addedCount: items.length, questions: allQuestions });
  });

  router.patch('/quizzes/:id/questions/:questionId', async (req, res) => {
    const parsed = questionSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      return;
    }

    const qRes = await db.query<QuestionRecord>(
      'SELECT * FROM questions WHERE id = $1 AND quiz_id = $2',
      [req.params.questionId, req.params.id]
    );
    if (qRes.rows.length === 0) {
      res.status(404).json({ error: 'QUESTION_NOT_FOUND' });
      return;
    }
    const q = qRes.rows[0];
    const d = parsed.data;

    await db.query(
      `UPDATE questions
       SET prompt = $1, question_type = $2, correct_answer = $3,
           min_value = $4, max_value = $5, unit = $6, time_limit_seconds = $7
       WHERE id = $8`,
      [
        d.prompt?.trim() ?? q.prompt,
        d.questionType ?? q.question_type,
        d.correctAnswer ?? q.correct_answer,
        d.minValue ?? q.min_value,
        d.maxValue ?? q.max_value,
        d.unit ?? q.unit,
        d.timeLimitSeconds ?? q.time_limit_seconds,
        q.id,
      ]
    );

    const updated = await db.query<QuestionRecord>('SELECT * FROM questions WHERE id = $1', [q.id]);
    engine.invalidateQuizCache(req.params.id);
    await engine.broadcastRoomState(req.params.id);
    res.json({ question: updated.rows[0] });
  });

  router.delete('/quizzes/:id/questions/:questionId', async (req, res) => {
    await db.query('DELETE FROM questions WHERE id = $1 AND quiz_id = $2', [
      req.params.questionId,
      req.params.id,
    ]);
    const remaining = await engine.getQuestions(req.params.id);
    for (let i = 0; i < remaining.length; i++) {
      await db.query('UPDATE questions SET order_index = $1 WHERE id = $2', [i, remaining[i].id]);
    }
    engine.invalidateQuizCache(req.params.id);
    await engine.broadcastRoomState(req.params.id);
    res.json({ deleted: true });
  });

  // Lifecycle controls
  const lifecycleAction = (fn: (quizId: string) => Promise<unknown>) => async (req: any, res: any) => {
    try {
      await fn(req.params.id);
      const state = await engine.buildRoomState(req.params.id, 'admin');
      res.json({ state });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'ACTION_FAILED' });
    }
  };

  router.post('/quizzes/:id/open-lobby', lifecycleAction((id) => engine.openLobby(id)));
  router.post('/quizzes/:id/start', lifecycleAction((id) => engine.startQuiz(id)));
  router.post('/quizzes/:id/pause', lifecycleAction((id) => engine.pauseQuiz(id)));
  router.post('/quizzes/:id/resume', lifecycleAction((id) => engine.resumeQuiz(id)));
  router.post('/quizzes/:id/close-question', lifecycleAction((id) => engine.closeCurrentQuestion(id)));
  router.post('/quizzes/:id/reveal', lifecycleAction((id) => engine.revealAnswer(id)));
  router.post('/quizzes/:id/show-leaderboard', lifecycleAction((id) => engine.showLeaderboard(id)));
  router.post('/quizzes/:id/hide-leaderboard', lifecycleAction((id) => engine.hideLeaderboard(id)));
  router.post('/quizzes/:id/show-participants', lifecycleAction((id) => engine.showParticipants(id)));
  router.post('/quizzes/:id/hide-participants', lifecycleAction((id) => engine.hideParticipants(id)));
  router.post('/quizzes/:id/next', lifecycleAction((id) => engine.nextQuestion(id)));
  router.post('/quizzes/:id/end', lifecycleAction((id) => engine.endQuiz(id)));

  router.get('/quizzes/:id/submissions', async (req, res) => {
    const questionId = req.query.questionId as string | undefined;
    let targetQuestionId = questionId;

    if (!targetQuestionId) {
      const state = await engine.buildRoomState(req.params.id, 'admin');
      targetQuestionId = state?.currentQuestion?.id;
    }

    if (!targetQuestionId) {
      res.json({ submissions: [] });
      return;
    }

    const rows = await db.query(
      `SELECT s.*, p.team_name, p.team_type, p.member_1_name, p.member_2_name
       FROM submissions s
       JOIN participants p ON p.id = s.participant_id
       WHERE s.question_id = $1
       ORDER BY s.submitted_at ASC`,
      [targetQuestionId]
    );

    res.json({ submissions: rows.rows });
  });

  router.get('/quizzes/:id/export', async (req, res) => {
    const quiz = await engine.getQuizById(req.params.id);
    if (!quiz) {
      res.status(404).json({ error: 'QUIZ_NOT_FOUND' });
      return;
    }
    const leaderboard = await engine.getLeaderboard(quiz.id);
    const format = (req.query.format as string) || 'csv';

    if (format === 'json') {
      res.json({ quiz: { id: quiz.id, title: quiz.title, roomCode: quiz.room_code }, leaderboard });
      return;
    }

    const headers = [
      'Rank',
      'Team Name',
      'Type',
      'Member 1',
      'Member 2',
      'Total Score',
      'Avg Abs Diff',
      'Questions Answered',
    ];
    const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const lines = [
      headers.join(','),
      ...leaderboard.map((e) =>
        [
          e.rank,
          escapeCsv(e.teamName),
          e.teamType,
          escapeCsv(e.member1Name),
          escapeCsv(e.member2Name || ''),
          e.totalScore,
          e.avgAbsDiff,
          e.answeredCount,
        ].join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${quiz.room_code.toLowerCase()}-results.csv"`
    );
    res.send(lines.join('\n'));
  });

  return router;
}
