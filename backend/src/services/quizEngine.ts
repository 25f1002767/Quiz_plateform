import { Server as SocketIOServer } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';
import { DatabaseAdapter } from '../db/database.js';
import {
  LeaderboardEntry,
  ParticipantRecord,
  PublicQuestion,
  QuestionRecord,
  QuizRecord,
  QuizStatus,
  ScoringConfig,
  SubmissionRecord,
} from '../types.js';
import {
  calculateEstimateScore,
  normalizeScoringConfig,
  rankParticipants,
} from './scoring.js';

export interface QuestionStats {
  totalSubmissions: number;
  averageEstimate: number | null;
  minEstimate: number | null;
  maxEstimate: number | null;
  closestTeam: { teamName: string; estimate: number; absDiff: number } | null;
}

export interface RoomPublicState {
  quiz: {
    id: string;
    title: string;
    description: string;
    roomCode: string;
    status: QuizStatus;
    currentQuestionIndex: number;
    totalQuestions: number;
    questionStartedAt: string | null;
    questionDeadlineAt: string | null;
    remainingSecondsOnPause: number | null;
    leaderboardApproved: boolean;
    scoringConfig: ScoringConfig;
  };
  serverTime: string;
  currentQuestion: PublicQuestion | null;
  submittedCount: number;
  totalParticipants: number;
  connectedParticipants: number;
  leaderboard: LeaderboardEntry[];
  questionStats: QuestionStats | null;
}

export class QuizEngine {
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private db: DatabaseAdapter,
    private io: SocketIOServer
  ) {}

  public clearTimer(quizId: string): void {
    const existing = this.timers.get(quizId);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(quizId);
    }
  }

  public clearAllTimers(): void {
    for (const t of this.timers.values()) {
      clearTimeout(t);
    }
    this.timers.clear();
  }

  private scheduleQuestionClose(quizId: string, deadlineIso: string): void {
    this.clearTimer(quizId);
    const delayMs = Math.max(50, new Date(deadlineIso).getTime() - Date.now());
    const timer = setTimeout(() => {
      this.revealAnswer(quizId).catch((err) => {
        console.error(`[QuizEngine] Failed auto-revealing answer for quiz ${quizId}:`, err);
      });
    }, delayMs);
    this.timers.set(quizId, timer);
  }

  public async getQuizById(quizId: string): Promise<QuizRecord | null> {
    const res = await this.db.query<QuizRecord>('SELECT * FROM quizzes WHERE id = $1', [quizId]);
    if (res.rows.length === 0) return null;
    return this.hydrateQuiz(res.rows[0]);
  }

  public async getQuizByRoomCode(roomCode: string): Promise<QuizRecord | null> {
    const normalized = roomCode.trim().toUpperCase();
    const res = await this.db.query<QuizRecord>('SELECT * FROM quizzes WHERE room_code = $1', [
      normalized,
    ]);
    if (res.rows.length === 0) return null;
    return this.hydrateQuiz(res.rows[0]);
  }

  private hydrateQuiz(row: QuizRecord): QuizRecord {
    return {
      ...row,
      leaderboard_approved: Boolean(row.leaderboard_approved),
      scoring_config: normalizeScoringConfig(row.scoring_config as unknown as string | ScoringConfig),
    };
  }

  public async getQuestions(quizId: string): Promise<QuestionRecord[]> {
    const res = await this.db.query<QuestionRecord>(
      'SELECT * FROM questions WHERE quiz_id = $1 ORDER BY order_index ASC',
      [quizId]
    );
    return res.rows;
  }

  public async getParticipants(quizId: string): Promise<ParticipantRecord[]> {
    const res = await this.db.query<ParticipantRecord>(
      'SELECT * FROM participants WHERE quiz_id = $1 ORDER BY total_score DESC, total_abs_diff ASC',
      [quizId]
    );
    return res.rows;
  }

  public async getLeaderboard(quizId: string): Promise<LeaderboardEntry[]> {
    const participants = await this.getParticipants(quizId);
    return rankParticipants(participants);
  }

  public async buildRoomState(
    quizId: string,
    role: 'admin' | 'participant' | 'display'
  ): Promise<RoomPublicState | null> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) return null;

    const questions = await this.getQuestions(quizId);
    const participants = await this.getParticipants(quizId);
    const leaderboard = rankParticipants(participants);

    const isQuestionPhase =
      quiz.status === 'question_active' ||
      quiz.status === 'paused' ||
      quiz.status === 'question_closed' ||
      quiz.status === 'answer_revealed';

    const activeQ =
      isQuestionPhase &&
      quiz.current_question_index >= 0 &&
      quiz.current_question_index < questions.length
        ? questions[quiz.current_question_index]
        : null;

    const canRevealAnswer =
      role === 'admin' || quiz.status === 'answer_revealed' || quiz.status === 'ended';

    let currentQuestion: PublicQuestion | null = null;
    if (activeQ) {
      currentQuestion = {
        id: activeQ.id,
        quiz_id: activeQ.quiz_id,
        order_index: activeQ.order_index,
        prompt: activeQ.prompt,
        question_type: activeQ.question_type,
        min_value: Number(activeQ.min_value),
        max_value: Number(activeQ.max_value),
        unit: activeQ.unit,
        time_limit_seconds: Number(activeQ.time_limit_seconds),
        ...(canRevealAnswer ? { correct_answer: Number(activeQ.correct_answer) } : {}),
      };
    }

    let submittedCount = 0;
    let questionStats: QuestionStats | null = null;

    if (activeQ) {
      const subRes = await this.db.query<SubmissionRecord & { team_name: string }>(
        `SELECT s.*, p.team_name
         FROM submissions s
         JOIN participants p ON p.id = s.participant_id
         WHERE s.question_id = $1`,
        [activeQ.id]
      );
      submittedCount = subRes.rows.length;

      if (canRevealAnswer && subRes.rows.length > 0) {
        const vals = subRes.rows.map((r) => Number(r.estimate_value));
        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        let closestRow = subRes.rows[0];
        let minDiff = Math.abs(Number(closestRow.estimate_value) - Number(activeQ.correct_answer));
        for (const r of subRes.rows) {
          const d = Math.abs(Number(r.estimate_value) - Number(activeQ.correct_answer));
          if (d < minDiff) {
            minDiff = d;
            closestRow = r;
          }
        }
        questionStats = {
          totalSubmissions: subRes.rows.length,
          averageEstimate: Math.round(avg * 100) / 100,
          minEstimate: Math.min(...vals),
          maxEstimate: Math.max(...vals),
          closestTeam: {
            teamName: closestRow.team_name,
            estimate: Number(closestRow.estimate_value),
            absDiff: Math.round(minDiff * 100) / 100,
          },
        };
      }
    }

    const showLeaderboardToPublic =
      role === 'admin' ||
      quiz.leaderboard_approved ||
      quiz.status === 'ended' ||
      quiz.status === 'leaderboard';

    return {
      quiz: {
        id: quiz.id,
        title: quiz.title,
        description: quiz.description,
        roomCode: quiz.room_code,
        status: quiz.status,
        currentQuestionIndex: Number(quiz.current_question_index),
        totalQuestions: questions.length,
        questionStartedAt: quiz.question_started_at,
        questionDeadlineAt: quiz.question_deadline_at,
        remainingSecondsOnPause: quiz.remaining_seconds_on_pause,
        leaderboardApproved: quiz.leaderboard_approved,
        scoringConfig: quiz.scoring_config,
      },
      serverTime: new Date().toISOString(),
      currentQuestion,
      submittedCount,
      totalParticipants: participants.length,
      connectedParticipants: participants.filter((p) => Boolean(p.is_connected)).length,
      leaderboard: showLeaderboardToPublic ? leaderboard : [],
      questionStats,
    };
  }

  public async broadcastRoomState(quizId: string): Promise<void> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) return;

    const [participantState, displayState, adminState] = await Promise.all([
      this.buildRoomState(quizId, 'participant'),
      this.buildRoomState(quizId, 'display'),
      this.buildRoomState(quizId, 'admin'),
    ]);

    if (participantState) {
      this.io.to(`quiz:${quiz.room_code}:participant`).emit('quiz:state', participantState);
    }
    if (displayState) {
      this.io.to(`quiz:${quiz.room_code}:display`).emit('quiz:state', displayState);
    }
    if (adminState) {
      this.io.to(`quiz:${quiz.room_code}:admin`).emit('quiz:state', adminState);
    }
  }

  public async openLobby(quizId: string): Promise<QuizRecord> {
    const now = new Date().toISOString();
    this.clearTimer(quizId);
    await this.db.query(
      `UPDATE quizzes
       SET status = 'lobby', current_question_index = -1,
           question_started_at = NULL, question_deadline_at = NULL,
           remaining_seconds_on_pause = NULL, updated_at = $1
       WHERE id = $2`,
      [now, quizId]
    );
    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async startQuestion(quizId: string, questionIndex: number): Promise<QuizRecord> {
    const questions = await this.getQuestions(quizId);
    if (questionIndex < 0 || questionIndex >= questions.length) {
      throw new Error('QUESTION_INDEX_OUT_OF_RANGE');
    }

    const q = questions[questionIndex];
    const nowMs = Date.now();
    const startedAt = new Date(nowMs).toISOString();
    const deadlineAt = new Date(nowMs + q.time_limit_seconds * 1000).toISOString();

    await this.db.query(
      `UPDATE quizzes
       SET status = 'question_active',
           current_question_index = $1,
           question_started_at = $2,
           question_deadline_at = $3,
           remaining_seconds_on_pause = NULL,
           updated_at = $4
       WHERE id = $5`,
      [questionIndex, startedAt, deadlineAt, startedAt, quizId]
    );

    this.scheduleQuestionClose(quizId, deadlineAt);
    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async startQuiz(quizId: string): Promise<QuizRecord> {
    return this.startQuestion(quizId, 0);
  }

  public async pauseQuiz(quizId: string): Promise<QuizRecord> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) throw new Error('QUIZ_NOT_FOUND');
    if (quiz.status !== 'question_active' || !quiz.question_deadline_at) {
      throw new Error('CANNOT_PAUSE_IN_CURRENT_STATE');
    }

    this.clearTimer(quizId);
    const remainingSec = Math.max(
      1,
      (new Date(quiz.question_deadline_at).getTime() - Date.now()) / 1000
    );
    const now = new Date().toISOString();

    await this.db.query(
      `UPDATE quizzes
       SET status = 'paused',
           remaining_seconds_on_pause = $1,
           question_deadline_at = NULL,
           updated_at = $2
       WHERE id = $3`,
      [Math.round(remainingSec * 100) / 100, now, quizId]
    );

    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async resumeQuiz(quizId: string): Promise<QuizRecord> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) throw new Error('QUIZ_NOT_FOUND');
    if (quiz.status !== 'paused') {
      throw new Error('CANNOT_RESUME_IN_CURRENT_STATE');
    }

    const remainingSec = Math.max(1, Number(quiz.remaining_seconds_on_pause ?? 15));
    const nowMs = Date.now();
    const deadlineAt = new Date(nowMs + remainingSec * 1000).toISOString();
    const nowIso = new Date(nowMs).toISOString();

    await this.db.query(
      `UPDATE quizzes
       SET status = 'question_active',
           question_deadline_at = $1,
           remaining_seconds_on_pause = NULL,
           updated_at = $2
       WHERE id = $3`,
      [deadlineAt, nowIso, quizId]
    );

    this.scheduleQuestionClose(quizId, deadlineAt);
    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async closeCurrentQuestion(quizId: string): Promise<QuizRecord> {
    this.clearTimer(quizId);
    const quiz = await this.getQuizById(quizId);
    if (!quiz) throw new Error('QUIZ_NOT_FOUND');

    if (quiz.status === 'question_active' || quiz.status === 'paused') {
      const now = new Date().toISOString();
      await this.db.query(
        `UPDATE quizzes
         SET status = 'question_closed',
             remaining_seconds_on_pause = NULL,
             updated_at = $1
         WHERE id = $2`,
        [now, quizId]
      );
      await this.broadcastRoomState(quizId);
    }

    return (await this.getQuizById(quizId))!;
  }

  public async revealAnswer(quizId: string): Promise<QuizRecord> {
    this.clearTimer(quizId);
    const quiz = await this.getQuizById(quizId);
    if (!quiz) throw new Error('QUIZ_NOT_FOUND');

    const questions = await this.getQuestions(quizId);
    const q = questions[quiz.current_question_index];
    if (!q) throw new Error('NO_ACTIVE_QUESTION');

    // Only score once if not already revealed
    if (quiz.status !== 'answer_revealed') {
      const participantsBefore = await this.getParticipants(quizId);
      const ranksBefore = rankParticipants(participantsBefore);
      const rankMapBefore = new Map(ranksBefore.map((r) => [r.participantId, r.rank]));

      const subRes = await this.db.query<SubmissionRecord>(
        'SELECT * FROM submissions WHERE question_id = $1',
        [q.id]
      );

      for (const sub of subRes.rows) {
        if (sub.score_awarded !== null && sub.score_awarded !== undefined) {
          continue;
        }
        const scored = calculateEstimateScore({
          estimate: Number(sub.estimate_value),
          actual: Number(q.correct_answer),
          responseTimeMs: Number(sub.response_time_ms),
          timeLimitSeconds: Number(q.time_limit_seconds),
          scoringConfig: quiz.scoring_config,
        });

        await this.db.query(
          'UPDATE submissions SET abs_diff = $1, score_awarded = $2 WHERE id = $3',
          [scored.absDiff, scored.totalScore, sub.id]
        );

        await this.db.query(
          `UPDATE participants
           SET total_score = total_score + $1,
               total_abs_diff = total_abs_diff + $2,
               total_response_ms = total_response_ms + $3,
               answered_count = answered_count + 1
           WHERE id = $4`,
          [scored.totalScore, scored.absDiff, Number(sub.response_time_ms), sub.participant_id]
        );
      }

      // Update rank movement on participants
      const participantsAfter = await this.getParticipants(quizId);
      const ranksAfter = rankParticipants(participantsAfter);
      for (const entry of ranksAfter) {
        const prevRank = rankMapBefore.get(entry.participantId) ?? entry.rank;
        await this.db.query(
          'UPDATE participants SET previous_rank = $1, current_rank = $2 WHERE id = $3',
          [prevRank, entry.rank, entry.participantId]
        );
      }
    }

    const now = new Date().toISOString();
    await this.db.query(
      `UPDATE quizzes
       SET status = 'answer_revealed',
           updated_at = $1
       WHERE id = $2`,
      [now, quizId]
    );

    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async showLeaderboard(quizId: string): Promise<QuizRecord> {
    this.clearTimer(quizId);
    const now = new Date().toISOString();
    await this.db.query(
      "UPDATE quizzes SET status = 'leaderboard', leaderboard_approved = $1, updated_at = $2 WHERE id = $3",
      [true, now, quizId]
    );
    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async hideLeaderboard(quizId: string): Promise<QuizRecord> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) throw new Error('QUIZ_NOT_FOUND');
    const now = new Date().toISOString();
    const nextStatus =
      quiz.status === 'leaderboard'
        ? quiz.current_question_index >= 0
          ? 'answer_revealed'
          : 'lobby'
        : quiz.status;
    await this.db.query(
      'UPDATE quizzes SET status = $1, leaderboard_approved = $2, updated_at = $3 WHERE id = $4',
      [nextStatus, false, now, quizId]
    );
    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async nextQuestion(quizId: string): Promise<QuizRecord> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) throw new Error('QUIZ_NOT_FOUND');
    const questions = await this.getQuestions(quizId);
    const nextIdx = Number(quiz.current_question_index) + 1;
    if (nextIdx >= questions.length) {
      return this.endQuiz(quizId);
    }
    return this.startQuestion(quizId, nextIdx);
  }

  public async endQuiz(quizId: string): Promise<QuizRecord> {
    this.clearTimer(quizId);
    const now = new Date().toISOString();
    await this.db.query(
      "UPDATE quizzes SET status = 'ended', updated_at = $1 WHERE id = $2",
      [now, quizId]
    );
    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async submitAnswer(
    quizId: string,
    participantId: string,
    estimateValue: number
  ): Promise<SubmissionRecord> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) throw new Error('QUIZ_NOT_FOUND');

    if (quiz.status !== 'question_active') {
      throw new Error('QUESTION_NOT_ACTIVE');
    }

    if (!quiz.question_deadline_at) {
      throw new Error('QUESTION_NOT_ACTIVE');
    }

    const nowMs = Date.now();
    const deadlineMs = new Date(quiz.question_deadline_at).getTime();
    if (nowMs > deadlineMs + 250) {
      await this.closeCurrentQuestion(quizId);
      throw new Error('QUESTION_DEADLINE_EXPIRED');
    }

    const questions = await this.getQuestions(quizId);
    const q = questions[quiz.current_question_index];
    if (!q) throw new Error('NO_ACTIVE_QUESTION');

    if (!Number.isFinite(estimateValue)) {
      throw new Error('INVALID_ESTIMATE');
    }
    if (estimateValue < Number(q.min_value) || estimateValue > Number(q.max_value)) {
      throw new Error('ESTIMATE_OUT_OF_RANGE');
    }

    // Check duplicate submission
    const existing = await this.db.query<SubmissionRecord>(
      'SELECT * FROM submissions WHERE question_id = $1 AND participant_id = $2',
      [q.id, participantId]
    );
    if (existing.rows.length > 0) {
      throw new Error('DUPLICATE_SUBMISSION');
    }

    const startedMs = quiz.question_started_at
      ? new Date(quiz.question_started_at).getTime()
      : nowMs;
    const responseTimeMs = Math.max(0, Math.min(q.time_limit_seconds * 1000, nowMs - startedMs));

    const id = uuidv4();
    const submittedAt = new Date(nowMs).toISOString();

    await this.db.query(
      `INSERT INTO submissions (
        id, quiz_id, question_id, participant_id, estimate_value, response_time_ms, submitted_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, quizId, q.id, participantId, estimateValue, responseTimeMs, submittedAt]
    );

    const created = await this.db.query<SubmissionRecord>(
      'SELECT * FROM submissions WHERE id = $1',
      [id]
    );

    // Broadcast updated submission count immediately
    await this.broadcastRoomState(quizId);

    return created.rows[0];
  }
}
