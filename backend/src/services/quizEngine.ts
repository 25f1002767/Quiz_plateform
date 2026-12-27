import { Server as SocketIOServer } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';
import { DatabaseAdapter, isUniqueConstraintError } from '../db/database.js';
import {
  LeaderboardEntry,
  ParticipantRecord,
  ParticipantRosterEntry,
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

export interface RoomCountsPayload {
  submittedCount: number;
  totalParticipants: number;
  connectedParticipants: number;
  serverTime: string;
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
    participantsVisible: boolean;
    scoringConfig: ScoringConfig;
  };
  serverTime: string;
  currentQuestion: PublicQuestion | null;
  submittedCount: number;
  totalParticipants: number;
  connectedParticipants: number;
  leaderboard: LeaderboardEntry[];
  participantsRoster: ParticipantRosterEntry[];
  questionStats: QuestionStats | null;
}

export class QuizEngine {
  private timers = new Map<string, NodeJS.Timeout>();
  private countsTimers = new Map<string, NodeJS.Timeout>();
  private quizCache = new Map<string, QuizRecord>();
  private roomCodeCache = new Map<string, string>();
  private questionsCache = new Map<string, QuestionRecord[]>();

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

  public clearCountsTimer(quizId: string): void {
    const existing = this.countsTimers.get(quizId);
    if (existing) {
      clearTimeout(existing);
      this.countsTimers.delete(quizId);
    }
  }

  public clearAllTimers(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const t of this.countsTimers.values()) clearTimeout(t);
    this.countsTimers.clear();
  }

  public invalidateQuizCache(quizId: string, roomCode?: string): void {
    const cached = this.quizCache.get(quizId);
    if (cached) {
      this.roomCodeCache.delete(cached.room_code);
    }
    if (roomCode) {
      this.roomCodeCache.delete(roomCode.trim().toUpperCase());
    }
    this.quizCache.delete(quizId);
    this.questionsCache.delete(quizId);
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

  /**
   * Throttled/debounced slim counts broadcast (at most once per 1000ms).
   * Eliminates O(N^3) broadcast storms during high-concurrency joins & submissions.
   */
  public scheduleCountsBroadcast(quizId: string, delayMs = 1000): void {
    if (this.countsTimers.has(quizId)) return;
    const timer = setTimeout(() => {
      this.countsTimers.delete(quizId);
      this.broadcastCounts(quizId).catch((err) => {
        console.error(`[QuizEngine] Failed broadcasting counts for quiz ${quizId}:`, err);
      });
    }, delayMs);
    this.countsTimers.set(quizId, timer);
  }

  public async broadcastCounts(quizId: string): Promise<void> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) return;

    const pCountsRes = await this.db.query<{ total: number | string; connected: number | string }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_connected THEN 1 ELSE 0 END) AS connected
       FROM participants WHERE quiz_id = $1 AND NOT has_left`,
      [quizId]
    );
    const totalParticipants = Number(pCountsRes.rows[0]?.total ?? 0);
    const connectedParticipants = Number(pCountsRes.rows[0]?.connected ?? 0);

    let submittedCount = 0;
    const questions = await this.getQuestions(quizId);
    const activeQ =
      quiz.current_question_index >= 0 && quiz.current_question_index < questions.length
        ? questions[quiz.current_question_index]
        : null;
    if (activeQ) {
      const subRes = await this.db.query<{ count: number | string }>(
        'SELECT COUNT(*) AS count FROM submissions WHERE question_id = $1',
        [activeQ.id]
      );
      submittedCount = Number(subRes.rows[0]?.count ?? 0);
    }

    const payload: RoomCountsPayload = {
      submittedCount,
      totalParticipants,
      connectedParticipants,
      serverTime: new Date().toISOString(),
    };

    this.io.to(`quiz:${quiz.room_code}:participant`).emit('quiz:counts', payload);
    this.io.to(`quiz:${quiz.room_code}:display`).emit('quiz:counts', payload);
    this.io.to(`quiz:${quiz.room_code}:admin`).emit('quiz:counts', payload);
  }

  public async getQuizById(quizId: string): Promise<QuizRecord | null> {
    const cached = this.quizCache.get(quizId);
    if (cached) return cached;

    const res = await this.db.query<QuizRecord>('SELECT * FROM quizzes WHERE id = $1', [quizId]);
    if (res.rows.length === 0) return null;
    const hydrated = this.hydrateQuiz(res.rows[0]);
    this.quizCache.set(hydrated.id, hydrated);
    this.roomCodeCache.set(hydrated.room_code, hydrated.id);
    return hydrated;
  }

  public async getQuizByRoomCode(roomCode: string): Promise<QuizRecord | null> {
    const normalized = roomCode.trim().toUpperCase();
    const cachedId = this.roomCodeCache.get(normalized);
    if (cachedId) {
      const cached = this.quizCache.get(cachedId);
      if (cached) return cached;
    }

    const res = await this.db.query<QuizRecord>('SELECT * FROM quizzes WHERE room_code = $1', [
      normalized,
    ]);
    if (res.rows.length === 0) return null;
    const hydrated = this.hydrateQuiz(res.rows[0]);
    this.quizCache.set(hydrated.id, hydrated);
    this.roomCodeCache.set(hydrated.room_code, hydrated.id);
    return hydrated;
  }

  private hydrateQuiz(row: QuizRecord): QuizRecord {
    return {
      ...row,
      leaderboard_approved: Boolean(row.leaderboard_approved),
      participants_visible: Boolean(row.participants_visible),
      scoring_config: normalizeScoringConfig(row.scoring_config as unknown as string | ScoringConfig),
    };
  }

  public async getQuestions(quizId: string): Promise<QuestionRecord[]> {
    const cached = this.questionsCache.get(quizId);
    if (cached) return cached;

    const res = await this.db.query<QuestionRecord>(
      'SELECT * FROM questions WHERE quiz_id = $1 ORDER BY order_index ASC',
      [quizId]
    );
    this.questionsCache.set(quizId, res.rows);
    return res.rows;
  }

  public async getParticipants(quizId: string, includeLeft = false): Promise<ParticipantRecord[]> {
    const whereClause = includeLeft ? 'quiz_id = $1' : 'quiz_id = $1 AND NOT has_left';
    const res = await this.db.query<ParticipantRecord>(
      `SELECT * FROM participants WHERE ${whereClause} ORDER BY total_score DESC, total_abs_diff ASC`,
      [quizId]
    );
    return res.rows;
  }

  public async getParticipantsRoster(quizId: string): Promise<ParticipantRosterEntry[]> {
    const res = await this.db.query<ParticipantRecord>(
      'SELECT * FROM participants WHERE quiz_id = $1 ORDER BY has_left ASC, joined_at ASC',
      [quizId]
    );
    const activeKeys = new Set<string>();
    const leftSeen = new Set<string>();
    const entries: ParticipantRosterEntry[] = [];

    for (const p of res.rows) {
      const key = `${p.team_name.trim().toLowerCase()}::${p.member_1_name.trim().toLowerCase()}`;
      const isLeft = Boolean(p.has_left);
      if (!isLeft) {
        activeKeys.add(key);
      } else {
        if (activeKeys.has(key) || leftSeen.has(key)) continue;
        leftSeen.add(key);
      }
      entries.push({
        id: p.id,
        teamName: p.team_name,
        teamType: p.team_type,
        memberName: p.member_1_name,
        partnerName: p.member_2_name,
        teamCode: p.team_code ?? null,
        isConnected: Boolean(p.is_connected),
        hasLeft: isLeft,
        joinedAt: p.joined_at,
        leftAt: p.left_at ?? null,
      });
    }
    return entries;
  }

  public async getLeaderboard(quizId: string): Promise<LeaderboardEntry[]> {
    const participants = await this.getParticipants(quizId);
    return rankParticipants(participants);
  }

  public async buildRoomState(
    quizId: string,
    role: 'admin' | 'participant' | 'display',
    options?: { leaderboardLimit?: number }
  ): Promise<RoomPublicState | null> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) return null;

    const questions = await this.getQuestions(quizId);

    const pCountsRes = await this.db.query<{ total: number | string; connected: number | string }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN is_connected THEN 1 ELSE 0 END) AS connected
       FROM participants WHERE quiz_id = $1 AND NOT has_left`,
      [quizId]
    );
    const totalParticipants = Number(pCountsRes.rows[0]?.total ?? 0);
    const connectedParticipants = Number(pCountsRes.rows[0]?.connected ?? 0);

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
      const countRes = await this.db.query<{ count: number | string }>(
        'SELECT COUNT(*) AS count FROM submissions WHERE question_id = $1',
        [activeQ.id]
      );
      submittedCount = Number(countRes.rows[0]?.count ?? 0);

      if (canRevealAnswer && submittedCount > 0) {
        const aggRes = await this.db.query<{
          avg_val: number;
          min_val: number;
          max_val: number;
        }>(
          `SELECT AVG(estimate_value) AS avg_val,
                  MIN(estimate_value) AS min_val,
                  MAX(estimate_value) AS max_val
           FROM submissions WHERE question_id = $1`,
          [activeQ.id]
        );
        const closestRes = await this.db.query<{
          team_name: string;
          estimate_value: number;
        }>(
          `SELECT p.team_name, s.estimate_value
           FROM submissions s
           JOIN participants p ON p.id = s.participant_id
           WHERE s.question_id = $1
           ORDER BY ABS(s.estimate_value - $2) ASC, s.response_time_ms ASC
           LIMIT 1`,
          [activeQ.id, Number(activeQ.correct_answer)]
        );
        const closestRow = closestRes.rows[0];
        const agg = aggRes.rows[0];
        questionStats = {
          totalSubmissions: submittedCount,
          averageEstimate: agg ? Math.round(Number(agg.avg_val) * 100) / 100 : null,
          minEstimate: agg ? Number(agg.min_val) : null,
          maxEstimate: agg ? Number(agg.max_val) : null,
          closestTeam: closestRow
            ? {
                teamName: closestRow.team_name,
                estimate: Number(closestRow.estimate_value),
                absDiff:
                  Math.round(
                    Math.abs(Number(closestRow.estimate_value) - Number(activeQ.correct_answer)) *
                      100
                  ) / 100,
              }
            : null,
        };
      }
    }

    const showLeaderboardToPublic =
      role === 'admin' ||
      quiz.leaderboard_approved ||
      quiz.status === 'ended' ||
      quiz.status === 'leaderboard';

    let leaderboard: LeaderboardEntry[] = [];
    if (showLeaderboardToPublic) {
      const limit = options?.leaderboardLimit;
      const participants = await this.getParticipants(quizId);
      const ranked = rankParticipants(participants);
      leaderboard = limit && limit > 0 ? ranked.slice(0, limit) : ranked;
    }

    const showRosterToPublic =
      role === 'admin' || Boolean(quiz.participants_visible) || quiz.status === 'participants';

    let participantsRoster: ParticipantRosterEntry[] = [];
    if (showRosterToPublic) {
      const roster = await this.getParticipantsRoster(quizId);
      // Only admin sees participants who left; public only sees active participants when admin shares it
      participantsRoster = role === 'admin' ? roster : roster.filter((r) => !r.hasLeft);
    }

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
        participantsVisible: Boolean(quiz.participants_visible),
        scoringConfig: quiz.scoring_config,
      },
      serverTime: new Date().toISOString(),
      currentQuestion,
      submittedCount,
      totalParticipants,
      connectedParticipants,
      leaderboard,
      participantsRoster,
      questionStats,
    };
  }

  public async broadcastRoomState(quizId: string): Promise<void> {
    this.clearCountsTimer(quizId);
    const quiz = await this.getQuizById(quizId);
    if (!quiz) return;

    const [participantState, displayState, adminState] = await Promise.all([
      this.buildRoomState(quizId, 'participant', { leaderboardLimit: 50 }),
      this.buildRoomState(quizId, 'display', { leaderboardLimit: 50 }),
      this.buildRoomState(quizId, 'admin', { leaderboardLimit: 100 }),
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
    this.invalidateQuizCache(quizId);
    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async startQuestion(quizId: string, questionIndex: number): Promise<QuizRecord> {
    this.questionsCache.delete(quizId);
    const questions = await this.getQuestions(quizId);
    if (questions.length === 0) {
      throw new Error('Add at least one question before starting the quiz.');
    }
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

    this.invalidateQuizCache(quizId);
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

    this.invalidateQuizCache(quizId);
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

    this.invalidateQuizCache(quizId);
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
      this.invalidateQuizCache(quizId);
      await this.broadcastRoomState(quizId);
    }

    return (await this.getQuizById(quizId))!;
  }

  /**
   * Scores all unscored submissions for the active question and updates participant
   * totals and ranks inside a single batched database transaction.
   */
  public async revealAnswer(quizId: string): Promise<QuizRecord> {
    this.clearTimer(quizId);
    const quiz = await this.getQuizById(quizId);
    if (!quiz) throw new Error('QUIZ_NOT_FOUND');

    const questions = await this.getQuestions(quizId);
    const q = questions[quiz.current_question_index];
    if (!q) throw new Error('NO_ACTIVE_QUESTION');

    if (quiz.status !== 'answer_revealed') {
      const participantsBefore = await this.getParticipants(quizId);
      const ranksBefore = rankParticipants(participantsBefore);
      const rankMapBefore = new Map(ranksBefore.map((r) => [r.participantId, r.rank]));

      const subRes = await this.db.query<SubmissionRecord>(
        'SELECT * FROM submissions WHERE question_id = $1 AND score_awarded IS NULL',
        [q.id]
      );

      const scoredSubs: Array<{ id: string; absDiff: number; totalScore: number }> = [];
      const subByParticipant = new Map<
        string,
        { absDiff: number; totalScore: number; responseTimeMs: number }
      >();

      for (const sub of subRes.rows) {
        const scored = calculateEstimateScore({
          estimate: Number(sub.estimate_value),
          actual: Number(q.correct_answer),
          responseTimeMs: Number(sub.response_time_ms),
          timeLimitSeconds: Number(q.time_limit_seconds),
          scoringConfig: quiz.scoring_config,
        });
        scoredSubs.push({ id: sub.id, absDiff: scored.absDiff, totalScore: scored.totalScore });
        subByParticipant.set(sub.participant_id, {
          absDiff: scored.absDiff,
          totalScore: scored.totalScore,
          responseTimeMs: Number(sub.response_time_ms),
        });
      }

      // Group participants by team (Solo = 1 member full score; Duo = average across joined members)
      const teamsByKey = new Map<string, ParticipantRecord[]>();
      for (const p of participantsBefore) {
        const key = p.team_name.trim().toLowerCase();
        const group = teamsByKey.get(key);
        if (group) group.push(p);
        else teamsByKey.set(key, [p]);
      }

      const participantDeltas = new Map<
        string,
        { scoreDelta: number; diffDelta: number; msDelta: number; ansDelta: number }
      >();

      for (const members of teamsByKey.values()) {
        const memberSubs = members
          .map((m) => subByParticipant.get(m.id))
          .filter((s): s is { absDiff: number; totalScore: number; responseTimeMs: number } =>
            Boolean(s)
          );

        if (memberSubs.length === 0) continue;

        const divisor = members.length; // 1 for Solo, 2 for 2-member Duo
        const sumScore = memberSubs.reduce((acc, s) => acc + s.totalScore, 0);
        const sumDiff = memberSubs.reduce((acc, s) => acc + s.absDiff, 0);
        const sumMs = memberSubs.reduce((acc, s) => acc + s.responseTimeMs, 0);

        const teamScoreDelta = Math.round(sumScore / divisor);
        const teamDiffDelta = Math.round((sumDiff / memberSubs.length) * 1000) / 1000;
        const teamMsDelta = Math.round(sumMs / memberSubs.length);

        for (const m of members) {
          participantDeltas.set(m.id, {
            scoreDelta: teamScoreDelta,
            diffDelta: teamDiffDelta,
            msDelta: teamMsDelta,
            ansDelta: 1,
          });
        }
      }

      // Compute updated ranks in memory before persisting
      const updatedParticipants = participantsBefore.map((p) => {
        const d = participantDeltas.get(p.id);
        if (!d) return p;
        return {
          ...p,
          total_score: Number(p.total_score) + d.scoreDelta,
          total_abs_diff: Number(p.total_abs_diff) + d.diffDelta,
          total_response_ms: Number(p.total_response_ms) + d.msDelta,
          answered_count: Number(p.answered_count) + d.ansDelta,
        };
      });
      const ranksAfter = rankParticipants(updatedParticipants);
      const rankEntryByParticipant = new Map<string, LeaderboardEntry>();
      for (const entry of ranksAfter) {
        const ids = entry.memberIds || [entry.participantId];
        for (const id of ids) {
          rankEntryByParticipant.set(id, entry);
        }
      }

      await this.db.transaction(async (tx) => {
        if (tx.client === 'postgres') {
          if (scoredSubs.length > 0) {
            const subIds = scoredSubs.map((s) => s.id);
            const subDiffs = scoredSubs.map((s) => s.absDiff);
            const subScores = scoredSubs.map((s) => s.totalScore);
            await tx.query(
              `UPDATE submissions AS s
               SET abs_diff = v.abs_diff, score_awarded = v.score_awarded
               FROM UNNEST($1::uuid[], $2::double precision[], $3::integer[])
                 AS v(id, abs_diff, score_awarded)
               WHERE s.id = v.id`,
              [subIds, subDiffs, subScores]
            );
          }

          if (updatedParticipants.length > 0) {
            const pIds: string[] = [];
            const scoreDeltas: number[] = [];
            const diffDeltas: number[] = [];
            const msDeltas: number[] = [];
            const ansDeltas: number[] = [];
            const prevRanks: number[] = [];
            const currRanks: number[] = [];

            for (const p of updatedParticipants) {
              const d = participantDeltas.get(p.id);
              const teamRank = rankEntryByParticipant.get(p.id)?.rank ?? 0;
              pIds.push(p.id);
              scoreDeltas.push(d?.scoreDelta ?? 0);
              diffDeltas.push(d?.diffDelta ?? 0);
              msDeltas.push(d?.msDelta ?? 0);
              ansDeltas.push(d?.ansDelta ?? 0);
              prevRanks.push(rankMapBefore.get(p.id) ?? teamRank);
              currRanks.push(teamRank);
            }

            await tx.query(
              `UPDATE participants AS p
               SET total_score = p.total_score + v.score_delta,
                   total_abs_diff = p.total_abs_diff + v.diff_delta,
                   total_response_ms = p.total_response_ms + v.ms_delta,
                   answered_count = p.answered_count + v.ans_delta,
                   previous_rank = v.prev_rank,
                   current_rank = v.curr_rank
               FROM UNNEST(
                 $1::uuid[], $2::integer[], $3::double precision[],
                 $4::bigint[], $5::integer[], $6::integer[], $7::integer[]
               ) AS v(id, score_delta, diff_delta, ms_delta, ans_delta, prev_rank, curr_rank)
               WHERE p.id = v.id`,
              [pIds, scoreDeltas, diffDeltas, msDeltas, ansDeltas, prevRanks, currRanks]
            );
          }
        } else {
          for (const s of scoredSubs) {
            await tx.query(
              'UPDATE submissions SET abs_diff = $1, score_awarded = $2 WHERE id = $3',
              [s.absDiff, s.totalScore, s.id]
            );
          }
          for (const p of updatedParticipants) {
            const d = participantDeltas.get(p.id);
            const teamRank = rankEntryByParticipant.get(p.id)?.rank ?? 0;
            const prevRank = rankMapBefore.get(p.id) ?? teamRank;
            await tx.query(
              `UPDATE participants
               SET total_score = total_score + $1,
                   total_abs_diff = total_abs_diff + $2,
                   total_response_ms = total_response_ms + $3,
                   answered_count = answered_count + $4,
                   previous_rank = $5,
                   current_rank = $6
               WHERE id = $7`,
              [
                d?.scoreDelta ?? 0,
                d?.diffDelta ?? 0,
                d?.msDelta ?? 0,
                d?.ansDelta ?? 0,
                prevRank,
                teamRank,
                p.id,
              ]
            );
          }
        }

        await tx.query(
          "UPDATE quizzes SET status = 'answer_revealed', updated_at = $1 WHERE id = $2",
          [new Date().toISOString(), quizId]
        );
      });
    } else {
      await this.db.query(
        "UPDATE quizzes SET status = 'answer_revealed', updated_at = $1 WHERE id = $2",
        [new Date().toISOString(), quizId]
      );
    }

    this.invalidateQuizCache(quizId);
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
    this.invalidateQuizCache(quizId);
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
    this.invalidateQuizCache(quizId);
    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async showParticipants(quizId: string): Promise<QuizRecord> {
    this.clearTimer(quizId);
    const now = new Date().toISOString();
    await this.db.query(
      "UPDATE quizzes SET status = 'participants', participants_visible = $1, updated_at = $2 WHERE id = $3",
      [true, now, quizId]
    );
    this.invalidateQuizCache(quizId);
    await this.broadcastRoomState(quizId);
    return (await this.getQuizById(quizId))!;
  }

  public async hideParticipants(quizId: string): Promise<QuizRecord> {
    const quiz = await this.getQuizById(quizId);
    if (!quiz) throw new Error('QUIZ_NOT_FOUND');
    const now = new Date().toISOString();
    const nextStatus =
      quiz.status === 'participants'
        ? quiz.current_question_index >= 0
          ? 'answer_revealed'
          : 'lobby'
        : quiz.status;
    await this.db.query(
      'UPDATE quizzes SET status = $1, participants_visible = $2, updated_at = $3 WHERE id = $4',
      [nextStatus, false, now, quizId]
    );
    this.invalidateQuizCache(quizId);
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
    this.invalidateQuizCache(quizId);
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

    if (quiz.status !== 'question_active' || !quiz.question_deadline_at) {
      throw new Error('QUESTION_NOT_ACTIVE');
    }

    const nowMs = Date.now();
    const deadlineMs = new Date(quiz.question_deadline_at).getTime();
    if (nowMs > deadlineMs + 250) {
      await this.revealAnswer(quizId);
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

    const startedMs = quiz.question_started_at
      ? new Date(quiz.question_started_at).getTime()
      : nowMs;
    const responseTimeMs = Math.max(0, Math.min(q.time_limit_seconds * 1000, nowMs - startedMs));

    const id = uuidv4();
    const submittedAt = new Date(nowMs).toISOString();

    try {
      await this.db.query(
        `INSERT INTO submissions (
          id, quiz_id, question_id, participant_id, estimate_value, response_time_ms, submitted_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, quizId, q.id, participantId, estimateValue, responseTimeMs, submittedAt]
      );
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        throw new Error('DUPLICATE_SUBMISSION');
      }
      throw err;
    }

    // Throttled slim counts broadcast (at most 1/sec, <150 bytes)
    this.scheduleCountsBroadcast(quizId);

    return {
      id,
      quiz_id: quizId,
      question_id: q.id,
      participant_id: participantId,
      estimate_value: estimateValue,
      abs_diff: null,
      score_awarded: null,
      response_time_ms: responseTimeMs,
      submitted_at: submittedAt,
    };
  }
}
