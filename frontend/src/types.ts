export type QuizStatus =
  | 'draft'
  | 'lobby'
  | 'question_active'
  | 'paused'
  | 'question_closed'
  | 'answer_revealed'
  | 'leaderboard'
  | 'participants'
  | 'ended';

export type QuestionType = 'percentage' | 'number';
export type TeamType = 'solo' | 'duo';
export type ScoringFormula = 'linear' | 'exponential' | 'tiered';

export interface ScoringConfig {
  formula: ScoringFormula;
  maxPoints: number;
  maxError: number;
  exactBonus: number;
  decayScale: number;
  speedTieBreaker: boolean;
  speedBonusMax: number;
  tiers?: { maxDiff: number; points: number }[];
}

export interface PublicQuestion {
  id: string;
  quiz_id: string;
  order_index: number;
  prompt: string;
  question_type: QuestionType;
  min_value: number;
  max_value: number;
  unit: string;
  time_limit_seconds: number;
  correct_answer?: number;
}

export interface AdminQuestion extends PublicQuestion {
  correct_answer: number;
}

export interface LeaderboardEntry {
  participantId: string;
  memberIds?: string[];
  teamName: string;
  teamType: TeamType;
  member1Name: string;
  member2Name: string | null;
  totalScore: number;
  avgAbsDiff: number;
  answeredCount: number;
  rank: number;
  previousRank: number;
  rankDelta: number;
  isConnected: boolean;
}

export interface QuestionStats {
  totalSubmissions: number;
  averageEstimate: number | null;
  minEstimate: number | null;
  maxEstimate: number | null;
  closestTeam: { teamName: string; estimate: number; absDiff: number } | null;
}

export interface ParticipantRosterEntry {
  id: string;
  teamName: string;
  teamType: TeamType;
  memberName: string;
  partnerName: string | null;
  teamCode: string | null;
  isConnected: boolean;
  hasLeft: boolean;
  joinedAt: string;
  leftAt: string | null;
}

export interface RoomState {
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
    participantsVisible?: boolean;
    scoringConfig: ScoringConfig;
  };
  serverTime: string;
  currentQuestion: PublicQuestion | null;
  submittedCount: number;
  totalParticipants: number;
  connectedParticipants: number;
  leaderboard: LeaderboardEntry[];
  participantsRoster?: ParticipantRosterEntry[];
  questionStats: QuestionStats | null;
}

export interface ParticipantProfile {
  id: string;
  quiz_id: string;
  team_name: string;
  team_type: TeamType;
  team_slot?: number;
  team_code?: string | null;
  member_1_name: string;
  member_2_name: string | null;
  total_score: number;
  current_rank: number;
}

export interface SubmissionRecord {
  id: string;
  question_id: string;
  participant_id: string;
  estimate_value: number;
  abs_diff: number | null;
  score_awarded: number | null;
  response_time_ms: number;
  submitted_at: string;
}

export interface PersonalHistoryItem {
  questionId: string;
  questionNumber: number;
  prompt: string;
  unit: string;
  yourEstimate: number;
  actualAnswer: number | null;
  absDiff: number | null;
  scoreAwarded: number | null;
}
