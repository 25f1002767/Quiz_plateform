import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { DatabaseAdapter, isUniqueConstraintError } from '../db/database.js';
import { requireParticipant, signParticipantToken } from '../middleware/auth.js';
import { QuizEngine } from '../services/quizEngine.js';
import { ParticipantRecord, SubmissionRecord } from '../types.js';

const joinSchema = z.object({
  roomCode: z.string().min(2).max(16),
  teamName: z.string().min(2).max(100),
  teamType: z.enum(['solo', 'duo']),
  member1Name: z.string().min(2).max(100),
  member2Name: z.string().max(100).optional(),
  teamCode: z.string().max(16).optional(),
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

    const { roomCode, teamName, teamType, member1Name, member2Name, teamCode } = parsed.data;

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
      'SELECT * FROM participants WHERE quiz_id = $1 AND LOWER(team_name) = LOWER($2) AND NOT has_left ORDER BY team_slot ASC',
      [quiz.id, teamName.trim()]
    );

    let teamSlot = 1;
    let resolvedMember2: string | null = null;
    let resolvedTeamCode: string | null = null;

    if (teamType === 'solo') {
      if (existingTeam.rows.length > 0) {
        res.status(409).json({
          error: 'TEAM_NAME_TAKEN',
          message: 'A participant or team with this name already exists in the room.',
        });
        return;
      }
    } else {
      // Duo team: up to 2 members can join with the same teamName + numerical teamCode
      if (existingTeam.rows.some((r) => r.team_type === 'solo')) {
        res.status(409).json({
          error: 'TEAM_NAME_TAKEN',
          message: 'A solo participant already uses this name.',
        });
        return;
      }
      if (existingTeam.rows.length >= 2) {
        res.status(409).json({
          error: 'TEAM_FULL',
          message: 'This Duo team already has 2 members.',
        });
        return;
      }
      if (existingTeam.rows.length === 1) {
        const slot1 = existingTeam.rows[0];
        const providedCode = (teamCode || '').trim();
        if (slot1.team_code && providedCode !== slot1.team_code) {
          res.status(403).json({
            error: 'INVALID_TEAM_CODE',
            message: 'Invalid numerical Team Code. Ask your partner for the 4-digit Team Code.',
          });
          return;
        }
        teamSlot = 2;
        resolvedTeamCode = slot1.team_code || null;
        resolvedMember2 = slot1.member_1_name;
        await db.query('UPDATE participants SET member_2_name = $1 WHERE id = $2', [
          member1Name.trim(),
          slot1.id,
        ]);
      } else {
        const providedCode = (teamCode || '').trim();
        if (providedCode && !/^\d{4,6}$/.test(providedCode)) {
          res.status(400).json({
            error: 'INVALID_TEAM_CODE_FORMAT',
            message: 'Team Code must be a 4-digit number (e.g. 4829).',
          });
          return;
        }
        teamSlot = 1;
        resolvedTeamCode = providedCode || String(Math.floor(1000 + Math.random() * 9000));
        resolvedMember2 = member2Name?.trim() || null;
      }
    }

    const participantId = uuidv4();
    const sessionToken = uuidv4();
    const now = new Date().toISOString();

    // Remove any previous 'left' entry for this same participant so they move from Left -> Live cleanly
    await db.query(
      'DELETE FROM participants WHERE quiz_id = $1 AND LOWER(team_name) = LOWER($2) AND LOWER(member_1_name) = LOWER($3) AND has_left',
      [quiz.id, teamName.trim(), member1Name.trim()]
    );

    try {
      await db.query(
        `INSERT INTO participants (
          id, quiz_id, team_name, team_type, team_slot, team_code, member_1_name, member_2_name,
          session_token, is_connected, joined_at, last_seen_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          participantId,
          quiz.id,
          teamName.trim(),
          teamType,
          teamSlot,
          resolvedTeamCode,
          member1Name.trim(),
          resolvedMember2,
          sessionToken,
          true,
          now,
          now,
        ]
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        res.status(409).json({
          error: teamType === 'duo' ? 'TEAM_FULL' : 'TEAM_NAME_TAKEN',
          message:
            teamType === 'duo'
              ? 'This Duo team already has 2 members.'
              : 'A participant or team with this name already exists in the room.',
        });
        return;
      }
      throw err;
    }

    const token = signParticipantToken(participantId, quiz.id, teamName.trim());
    const participantRes = await db.query<ParticipantRecord>(
      'SELECT * FROM participants WHERE id = $1',
      [participantId]
    );

    engine.scheduleCountsBroadcast(quiz.id);
    const state = await engine.buildRoomState(quiz.id, 'participant', { leaderboardLimit: 50 });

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

    const historyRes = await db.query<{
      question_id: string;
      order_index: number;
      prompt: string;
      unit: string;
      correct_answer: number;
      estimate_value: number;
      abs_diff: number | null;
      score_awarded: number | null;
    }>(
      `SELECT q.id AS question_id, q.order_index, q.prompt, q.unit, q.correct_answer,
              s.estimate_value, s.abs_diff, s.score_awarded
       FROM submissions s
       JOIN questions q ON q.id = s.question_id
       WHERE s.participant_id = $1
       ORDER BY q.order_index ASC`,
      [participantId]
    );

    const myHistory = historyRes.rows.map((row) => {
      const isRevealed =
        row.score_awarded !== null ||
        state?.quiz.status === 'ended' ||
        (state?.quiz.status === 'answer_revealed' &&
          state?.currentQuestion?.id === row.question_id);
      return {
        questionId: row.question_id,
        questionNumber: Number(row.order_index) + 1,
        prompt: row.prompt,
        unit: row.unit,
        yourEstimate: Number(row.estimate_value),
        actualAnswer: isRevealed ? Number(row.correct_answer) : null,
        absDiff: row.abs_diff !== null ? Number(row.abs_diff) : null,
        scoreAwarded: row.score_awarded !== null ? Number(row.score_awarded) : null,
      };
    });

    res.json({
      participant: pRes.rows[0],
      state,
      mySubmission,
      myHistory,
    });
  });

  router.post('/leave', requireParticipant, async (req, res) => {
    if (req.auth?.role !== 'participant') return;
    const { participantId, quizId } = req.auth;

    const pRes = await db.query<ParticipantRecord>(
      'SELECT * FROM participants WHERE id = $1 AND NOT has_left',
      [participantId]
    );
    if (pRes.rows.length > 0) {
      const leaving = pRes.rows[0];
      const now = new Date().toISOString();
      // Keep only one 'left' record per participant
      await db.query(
        'DELETE FROM participants WHERE quiz_id = $1 AND LOWER(team_name) = LOWER($2) AND LOWER(member_1_name) = LOWER($3) AND has_left',
        [quizId, leaving.team_name, leaving.member_1_name]
      );
      await db.query(
        'UPDATE participants SET has_left = $1, is_connected = $2, left_at = $3 WHERE id = $4',
        [true, false, now, participantId]
      );

      if (leaving.team_type === 'duo') {
        const remaining = await db.query<ParticipantRecord>(
          'SELECT * FROM participants WHERE quiz_id = $1 AND LOWER(team_name) = LOWER($2) AND NOT has_left',
          [quizId, leaving.team_name]
        );
        for (const r of remaining.rows) {
          await db.query(
            'UPDATE participants SET team_slot = 1, member_2_name = NULL WHERE id = $1',
            [r.id]
          );
        }
      }

      const quiz = await engine.getQuizById(quizId);
      if (
        quiz &&
        (quiz.status === 'lobby' ||
          quiz.status === 'draft' ||
          quiz.status === 'participants' ||
          quiz.participants_visible)
      ) {
        await engine.broadcastRoomState(quizId);
      } else {
        engine.scheduleCountsBroadcast(quizId);
      }
    }

    res.json({ left: true });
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
