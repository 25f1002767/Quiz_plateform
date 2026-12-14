import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { DatabaseAdapter } from '../db/database.js';
import { requireParticipant, signParticipantToken } from '../middleware/auth.js';
import { QuizEngine } from '../services/quizEngine.js';
import { ParticipantRecord, SubmissionRecord } from '../types.js';

const joinSchema = z.object({
  roomCode: z.string().min(2).max(16),
  teamName: z.string().min(2).max(100),
  teamType: z.enum(['solo', 'duo']),
  member1Name: z.string().min(2).max(100),
  member2Name: z.string().max(100).optional(),
});

const submitSchema = z.object({
  estimateValue: z.number().finite(),
});

export function createParticipantRoutes(db: DatabaseAdapter, engine: QuizEngine): Router {
  const router = Router();

  router.post('/join', async (req, res) => {
    const parsed = joinSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      return;
    }

    const { roomCode, teamName, teamType, member1Name, member2Name } = parsed.data;
    if (teamType === 'duo' && (!member2Name || member2Name.trim().length < 2)) {
      res.status(400).json({
        error: 'DUO_MEMBER_REQUIRED',
        message: 'Duo teams must provide both Member 1 and Member 2 names.',
      });
      return;
    }

    const quiz = await engine.getQuizByRoomCode(roomCode);
    if (!quiz) {
      res.status(404).json({ error: 'ROOM_NOT_FOUND', message: 'Invalid room code.' });
      return;
    }
    if (quiz.status === 'draft') {
      res.status(403).json({ error: 'QUIZ_NOT_OPEN', message: 'This quiz is not open for joining yet.' });
      return;
    }
    if (quiz.status === 'ended') {
      res.status(403).json({ error: 'QUIZ_ENDED', message: 'This quiz has already ended.' });
      return;
    }

    const existingTeam = await db.query<ParticipantRecord>(
      'SELECT * FROM participants WHERE quiz_id = $1 AND LOWER(team_name) = LOWER($2)',
      [quiz.id, teamName.trim()]
    );
    if (existingTeam.rows.length > 0) {
      res.status(409).json({
        error: 'TEAM_NAME_TAKEN',
        message: 'A participant or team with this name already exists in the room.',
      });
      return;
    }

    const participantId = uuidv4();
    const sessionToken = uuidv4();
    const now = new Date().toISOString();

    await db.query(
      `INSERT INTO participants (
        id, quiz_id, team_name, team_type, member_1_name, member_2_name,
        session_token, is_connected, joined_at, last_seen_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        participantId,
        quiz.id,
        teamName.trim(),
        teamType,
        member1Name.trim(),
        teamType === 'duo' ? member2Name!.trim() : null,
        sessionToken,
        true,
        now,
        now,
      ]
    );

    const token = signParticipantToken(participantId, quiz.id, teamName.trim());
    const participantRes = await db.query<ParticipantRecord>(
      'SELECT * FROM participants WHERE id = $1',
      [participantId]
    );

    await engine.broadcastRoomState(quiz.id);
    const state = await engine.buildRoomState(quiz.id, 'participant');

    res.status(201).json({
      token,
      participant: participantRes.rows[0],
      state,
    });
  });

  router.get('/me', requireParticipant, async (req, res) => {
    if (req.auth?.role !== 'participant') return;
    const { participantId, quizId } = req.auth;

    const pRes = await db.query<ParticipantRecord>('SELECT * FROM participants WHERE id = $1', [
      participantId,
    ]);
    if (pRes.rows.length === 0) {
      res.status(404).json({ error: 'PARTICIPANT_NOT_FOUND' });
      return;
    }

    await db.query(
      'UPDATE participants SET is_connected = $1, last_seen_at = $2 WHERE id = $3',
      [true, new Date().toISOString(), participantId]
    );

    const state = await engine.buildRoomState(quizId, 'participant');
    let mySubmission: SubmissionRecord | null = null;
    if (state?.currentQuestion) {
      const subRes = await db.query<SubmissionRecord>(
        'SELECT * FROM submissions WHERE question_id = $1 AND participant_id = $2',
        [state.currentQuestion.id, participantId]
      );
      if (subRes.rows.length > 0) {
        mySubmission = subRes.rows[0];
      }
    }

    res.json({
      participant: pRes.rows[0],
      state,
      mySubmission,
    });
  });

  router.post('/submit', requireParticipant, async (req, res) => {
    if (req.auth?.role !== 'participant') return;
    const parsed = submitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      return;
    }

    try {
      const submission = await engine.submitAnswer(
        req.auth.quizId,
        req.auth.participantId,
        parsed.data.estimateValue
      );
      res.status(201).json({ submission });
    } catch (err: any) {
      const code = err.message || 'SUBMIT_FAILED';
      const status =
        code === 'DUPLICATE_SUBMISSION'
          ? 409
          : code === 'QUIZ_NOT_FOUND'
            ? 404
            : 400;
      res.status(status).json({ error: code, message: code });
    }
  });

  return router;
}
