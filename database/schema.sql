-- Margazhi'27 GenZ – Romeo & Juliet Live Survey Quiz Platform
-- PostgreSQL Database Schema

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS admins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username VARCHAR(100) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS quizzes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    room_code VARCHAR(16) UNIQUE NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'draft',
    -- status: draft | lobby | question_active | paused | question_closed | answer_revealed | leaderboard | ended
    current_question_index INTEGER NOT NULL DEFAULT -1,
    question_started_at TIMESTAMPTZ,
    question_deadline_at TIMESTAMPTZ,
    remaining_seconds_on_pause DOUBLE PRECISION,
    leaderboard_approved BOOLEAN NOT NULL DEFAULT FALSE,
    participants_visible BOOLEAN NOT NULL DEFAULT FALSE,
    scoring_config JSONB NOT NULL DEFAULT '{"formula":"linear","maxPoints":1000,"maxError":50,"exactBonus":100,"decayScale":15,"speedTieBreaker":true,"speedBonusMax":50}'::jsonb,
    created_by UUID REFERENCES admins(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quiz_id UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
    order_index INTEGER NOT NULL,
    prompt TEXT NOT NULL,
    question_type VARCHAR(16) NOT NULL DEFAULT 'percentage',
    -- question_type: percentage | number
    correct_answer DOUBLE PRECISION NOT NULL,
    min_value DOUBLE PRECISION NOT NULL DEFAULT 0,
    max_value DOUBLE PRECISION NOT NULL DEFAULT 100,
    unit VARCHAR(32) NOT NULL DEFAULT '%',
    time_limit_seconds INTEGER NOT NULL DEFAULT 30,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (quiz_id, order_index)
);

CREATE TABLE IF NOT EXISTS participants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quiz_id UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
    team_name VARCHAR(120) NOT NULL,
    team_type VARCHAR(16) NOT NULL DEFAULT 'solo',
    -- team_type: solo | duo
    team_slot INTEGER NOT NULL DEFAULT 1,
    team_code VARCHAR(16),
    member_1_name VARCHAR(120) NOT NULL,
    member_2_name VARCHAR(120),
    session_token VARCHAR(128) UNIQUE NOT NULL,
    total_score INTEGER NOT NULL DEFAULT 0,
    total_abs_diff DOUBLE PRECISION NOT NULL DEFAULT 0,
    total_response_ms BIGINT NOT NULL DEFAULT 0,
    answered_count INTEGER NOT NULL DEFAULT 0,
    current_rank INTEGER NOT NULL DEFAULT 0,
    previous_rank INTEGER NOT NULL DEFAULT 0,
    is_connected BOOLEAN NOT NULL DEFAULT TRUE,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quiz_id UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
    question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
    participant_id UUID NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    estimate_value DOUBLE PRECISION NOT NULL,
    abs_diff DOUBLE PRECISION,
    score_awarded INTEGER,
    response_time_ms INTEGER NOT NULL DEFAULT 0,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (question_id, participant_id)
);

CREATE INDEX IF NOT EXISTS idx_quizzes_room_code ON quizzes(room_code);
CREATE INDEX IF NOT EXISTS idx_questions_quiz_order ON questions(quiz_id, order_index);
CREATE INDEX IF NOT EXISTS idx_participants_quiz_score ON participants(quiz_id, total_score DESC, total_abs_diff ASC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_quiz_team_slot ON participants(quiz_id, LOWER(team_name), team_slot);
CREATE INDEX IF NOT EXISTS idx_submissions_question ON submissions(question_id);
CREATE INDEX IF NOT EXISTS idx_submissions_participant ON submissions(participant_id);
