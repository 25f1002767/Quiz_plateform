import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Pool, PoolClient } from 'pg';
import { config } from '../config.js';

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
}

export interface DatabaseAdapter {
  client: 'postgres' | 'sqlite';
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  execute(sql: string, params?: unknown[]): Promise<void>;
  transaction<T>(fn: (tx: DatabaseAdapter) => Promise<T>): Promise<T>;
  initSchema(): Promise<void>;
  healthCheck(): Promise<boolean>;
  close(): Promise<void>;
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string };
  return (
    e.code === '23505' ||
    e.code === 'ERR_SQLITE_ERROR' && Boolean(e.message?.includes('UNIQUE constraint failed')) ||
    Boolean(e.message?.includes('UNIQUE constraint failed')) ||
    Boolean(e.message?.includes('duplicate key value'))
  );
}

/**
 * Translates PostgreSQL-style $1, $2 placeholders to SQLite ? placeholders,
 * expanding repeated parameter references in order.
 */
function convertPgToSqliteParams(sql: string, params: unknown[] = []): { sql: string; params: unknown[] } {
  const orderedParams: unknown[] = [];
  const convertedSql = sql.replace(/\$(\d+)/g, (_match, idxStr: string) => {
    const idx = Number(idxStr) - 1;
    orderedParams.push(params[idx]);
    return '?';
  });
  return { sql: convertedSql, params: orderedParams };
}

class SqliteAdapter implements DatabaseAdapter {
  public readonly client = 'sqlite' as const;
  private db: DatabaseSync;

  constructor(sqlitePath: string) {
    if (sqlitePath !== ':memory:') {
      const dir = path.dirname(path.resolve(sqlitePath));
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(sqlitePath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA journal_mode = WAL;');
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<QueryResult<T>> {
    const { sql: sqliteSql, params: sqliteParams } = convertPgToSqliteParams(sql, params);
    const normalizedParams = sqliteParams.map((p) => {
      if (typeof p === 'boolean') return p ? 1 : 0;
      if (p === undefined) return null;
      return p;
    });
    const stmt = this.db.prepare(sqliteSql);
    const upper = sqliteSql.trimStart().toUpperCase();
    if (upper.startsWith('SELECT') || upper.includes('RETURNING')) {
      const rows = stmt.all(...(normalizedParams as never[])) as T[];
      return { rows, rowCount: rows.length };
    }
    const info = stmt.run(...(normalizedParams as never[]));
    return { rows: [], rowCount: Number(info.changes ?? 0) };
  }

  async execute(sql: string, params: unknown[] = []): Promise<void> {
    if (params.length === 0) {
      this.db.exec(sql);
      return;
    }
    await this.query(sql, params);
  }

  async transaction<T>(fn: (tx: DatabaseAdapter) => Promise<T>): Promise<T> {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = await fn(this);
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  async initSchema(): Promise<void> {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS admins (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS quizzes (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        room_code TEXT UNIQUE NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        current_question_index INTEGER NOT NULL DEFAULT -1,
        question_started_at TEXT,
        question_deadline_at TEXT,
        remaining_seconds_on_pause REAL,
        leaderboard_approved INTEGER NOT NULL DEFAULT 1,
        participants_visible INTEGER NOT NULL DEFAULT 0,
        scoring_config TEXT NOT NULL,
        created_by TEXT REFERENCES admins(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY,
        quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
        order_index INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        question_type TEXT NOT NULL DEFAULT 'percentage',
        correct_answer REAL NOT NULL,
        min_value REAL NOT NULL DEFAULT 0,
        max_value REAL NOT NULL DEFAULT 100,
        unit TEXT NOT NULL DEFAULT '%',
        time_limit_seconds INTEGER NOT NULL DEFAULT 30,
        created_at TEXT NOT NULL,
        UNIQUE (quiz_id, order_index)
      );

      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY,
        quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
        team_name TEXT NOT NULL,
        team_type TEXT NOT NULL DEFAULT 'solo',
        team_slot INTEGER NOT NULL DEFAULT 1,
        team_code TEXT,
        member_1_name TEXT NOT NULL,
        member_2_name TEXT,
        session_token TEXT UNIQUE NOT NULL,
        total_score INTEGER NOT NULL DEFAULT 0,
        total_abs_diff REAL NOT NULL DEFAULT 0,
        total_response_ms INTEGER NOT NULL DEFAULT 0,
        answered_count INTEGER NOT NULL DEFAULT 0,
        current_rank INTEGER NOT NULL DEFAULT 0,
        previous_rank INTEGER NOT NULL DEFAULT 0,
        is_connected INTEGER NOT NULL DEFAULT 1,
        has_left INTEGER NOT NULL DEFAULT 0,
        joined_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        left_at TEXT
      );

      CREATE TABLE IF NOT EXISTS submissions (
        id TEXT PRIMARY KEY,
        quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
        question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
        participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        estimate_value REAL NOT NULL,
        abs_diff REAL,
        score_awarded INTEGER,
        response_time_ms INTEGER NOT NULL DEFAULT 0,
        submitted_at TEXT NOT NULL,
        UNIQUE (question_id, participant_id)
      );

      CREATE INDEX IF NOT EXISTS idx_quizzes_room_code ON quizzes(room_code);
      CREATE INDEX IF NOT EXISTS idx_questions_quiz_order ON questions(quiz_id, order_index);
      CREATE INDEX IF NOT EXISTS idx_participants_quiz_score ON participants(quiz_id, total_score DESC, total_abs_diff ASC);
      DROP INDEX IF EXISTS idx_participants_quiz_team_lower;
      CREATE INDEX IF NOT EXISTS idx_submissions_question ON submissions(question_id);
      CREATE INDEX IF NOT EXISTS idx_submissions_participant ON submissions(participant_id);
    `);

    const quizCols = this.db.prepare('PRAGMA table_info(quizzes)').all() as Array<{ name: string }>;
    if (!quizCols.some((c) => c.name === 'participants_visible')) {
      this.db.exec('ALTER TABLE quizzes ADD COLUMN participants_visible INTEGER NOT NULL DEFAULT 0;');
    }

    const cols = this.db.prepare('PRAGMA table_info(participants)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'team_slot')) {
      this.db.exec('ALTER TABLE participants ADD COLUMN team_slot INTEGER NOT NULL DEFAULT 1;');
    }
    if (!cols.some((c) => c.name === 'team_code')) {
      this.db.exec('ALTER TABLE participants ADD COLUMN team_code TEXT;');
    }
    if (!cols.some((c) => c.name === 'has_left')) {
      this.db.exec('ALTER TABLE participants ADD COLUMN has_left INTEGER NOT NULL DEFAULT 0;');
    }
    if (!cols.some((c) => c.name === 'left_at')) {
      this.db.exec('ALTER TABLE participants ADD COLUMN left_at TEXT;');
    }
    this.db.exec('DROP INDEX IF EXISTS idx_participants_quiz_team_slot;');
    this.db.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_quiz_team_slot_active ON participants(quiz_id, LOWER(team_name), team_slot) WHERE has_left = 0;'
    );
  }

  async healthCheck(): Promise<boolean> {
    const res = await this.query('SELECT 1 AS ok');
    return res.rows.length === 1;
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

class PostgresAdapter implements DatabaseAdapter {
  public readonly client = 'postgres' as const;
  private pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      ssl: config.isProd ? { rejectUnauthorized: false } : undefined,
      max: Number(process.env.PG_POOL_MAX || 50),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<QueryResult<T>> {
    const result = await this.pool.query(sql, params);
    return {
      rows: result.rows as T[],
      rowCount: result.rowCount ?? result.rows.length,
    };
  }

  async execute(sql: string, params: unknown[] = []): Promise<void> {
    await this.pool.query(sql, params);
  }

  async transaction<T>(fn: (tx: DatabaseAdapter) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    const txAdapter: DatabaseAdapter = {
      client: 'postgres',
      query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
        const res = await client.query(sql, params);
        return { rows: res.rows as R[], rowCount: res.rowCount ?? res.rows.length };
      },
      execute: async (sql: string, params: unknown[] = []) => {
        await client.query(sql, params);
      },
      transaction: async <R>(nested: (t: DatabaseAdapter) => Promise<R>) => nested(txAdapter),
      initSchema: async () => {},
      healthCheck: async () => true,
      close: async () => {},
    };
    try {
      await client.query('BEGIN');
      const result = await fn(txAdapter);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async initSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS admins (
        id UUID PRIMARY KEY,
        username VARCHAR(100) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS quizzes (
        id UUID PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        room_code VARCHAR(16) UNIQUE NOT NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'draft',
        current_question_index INTEGER NOT NULL DEFAULT -1,
        question_started_at TIMESTAMPTZ,
        question_deadline_at TIMESTAMPTZ,
        remaining_seconds_on_pause DOUBLE PRECISION,
        leaderboard_approved BOOLEAN NOT NULL DEFAULT TRUE,
        participants_visible BOOLEAN NOT NULL DEFAULT FALSE,
        scoring_config JSONB NOT NULL,
        created_by UUID REFERENCES admins(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS questions (
        id UUID PRIMARY KEY,
        quiz_id UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
        order_index INTEGER NOT NULL,
        prompt TEXT NOT NULL,
        question_type VARCHAR(16) NOT NULL DEFAULT 'percentage',
        correct_answer DOUBLE PRECISION NOT NULL,
        min_value DOUBLE PRECISION NOT NULL DEFAULT 0,
        max_value DOUBLE PRECISION NOT NULL DEFAULT 100,
        unit VARCHAR(32) NOT NULL DEFAULT '%',
        time_limit_seconds INTEGER NOT NULL DEFAULT 30,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (quiz_id, order_index)
      );

      CREATE TABLE IF NOT EXISTS participants (
        id UUID PRIMARY KEY,
        quiz_id UUID NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
        team_name VARCHAR(120) NOT NULL,
        team_type VARCHAR(16) NOT NULL DEFAULT 'solo',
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
        has_left BOOLEAN NOT NULL DEFAULT FALSE,
        joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        left_at TIMESTAMPTZ
      );

      ALTER TABLE quizzes ADD COLUMN IF NOT EXISTS participants_visible BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE participants DROP CONSTRAINT IF EXISTS participants_quiz_id_team_name_key;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS team_slot INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS team_code VARCHAR(16);
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS has_left BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE participants ADD COLUMN IF NOT EXISTS left_at TIMESTAMPTZ;

      CREATE TABLE IF NOT EXISTS submissions (
        id UUID PRIMARY KEY,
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
      DROP INDEX IF EXISTS idx_participants_quiz_team_lower;
      DROP INDEX IF EXISTS idx_participants_quiz_team_slot;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_quiz_team_slot_active ON participants(quiz_id, LOWER(team_name), team_slot) WHERE has_left = FALSE;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_quiz_team_lower ON participants(quiz_id, LOWER(team_name));
      CREATE INDEX IF NOT EXISTS idx_submissions_question ON submissions(question_id);
      CREATE INDEX IF NOT EXISTS idx_submissions_participant ON submissions(participant_id);
    `);
  }

  async healthCheck(): Promise<boolean> {
    const res = await this.pool.query('SELECT 1 AS ok');
    return res.rows.length === 1;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function createDatabase(overrideSqlitePath?: string): DatabaseAdapter {
  if (overrideSqlitePath) {
    return new SqliteAdapter(overrideSqlitePath);
  }
  if (config.dbClient === 'postgres' && config.databaseUrl) {
    return new PostgresAdapter(config.databaseUrl);
  }
  return new SqliteAdapter(config.sqlitePath);
}
