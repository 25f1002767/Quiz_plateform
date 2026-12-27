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

export interface TierRule {
  maxDiff: number;
  points: number;
}

export interface ScoringConfig {
  formula: ScoringFormula;
  maxPoints: number;
  maxError: number;
  exactBonus: number;
  decayScale: number;
  speedTieBreaker: boolean;
  speedBonusMax: number;
  tiers?: TierRule[];
}

export const DEFAULT_SCORING_CONFIG: ScoringConfig = {
  formula: 'linear',
  maxPoints: 1000,
  maxError: 50,
  exactBonus: 100,
  decayScale: 15,
  speedTieBreaker: true,
  speedBonusMax: 50,
  tiers: [
    { maxDiff: 2, points: 1000 },
    { maxDiff: 5, points: 800 },
    { maxDiff: 10, points: 550 },
    { maxDiff: 20, points: 300 },
    { maxDiff: 35, points: 100 },
  ],
};

export interface AdminRecord {
  id: string;
  username: string;
  password_hash: string;
  created_at: string;
}

export interface QuizRecord {
  id: string;
  title: string;
  description: string;
  room_code: string;
  status: QuizStatus;
  current_question_index: number;
  question_started_at: string | null;
  question_deadline_at: string | null;
  remaining_seconds_on_pause: number | null;
  leaderboard_approved: boolean;
  participants_visible?: boolean;
  scoring_config: ScoringConfig;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface QuestionRecord {
  id: string;
  quiz_id: string;
  order_index: number;
  prompt: string;
  question_type: QuestionType;
  correct_answer: number;
  min_value: number;
  max_value: number;
  unit: string;
  time_limit_seconds: number;
  created_at: string;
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

export interface ParticipantRecord {
  id: string;
  quiz_id: string;
  team_name: string;
  team_type: TeamType;
  team_slot?: number;
  team_code?: string | null;
  member_1_name: string;
  member_2_name: string | null;
  session_token: string;
  total_score: number;
  total_abs_diff: number;
  total_response_ms: number;
  answered_count: number;
  current_rank: number;
  previous_rank: number;
  is_connected: boolean;
  has_left?: boolean;
  joined_at: string;
  last_seen_at: string;
  left_at?: string | null;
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

export interface SubmissionRecord {
  id: string;
  quiz_id: string;
  question_id: string;
  participant_id: string;
  estimate_value: number;
  abs_diff: number | null;
  score_awarded: number | null;
  response_time_ms: number;
  submitted_at: string;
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
