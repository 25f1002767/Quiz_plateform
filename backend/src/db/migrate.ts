import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config.js';
import { createDatabase, DatabaseAdapter } from './database.js';
import { DEFAULT_SCORING_CONFIG } from '../types.js';

export async function ensureAdminAndSampleQuiz(db: DatabaseAdapter): Promise<void> {
  const existingAdmin = await db.query<{ id: string }>(
    'SELECT id FROM admins WHERE username = $1',
    [config.adminUsername]
  );

  let adminId: string;
  const passwordHash = await bcrypt.hash(config.adminPassword, 10);
  if (existingAdmin.rows.length === 0) {
    adminId = uuidv4();
    await db.query(
      'INSERT INTO admins (id, username, password_hash, created_at) VALUES ($1, $2, $3, $4)',
      [adminId, config.adminUsername, passwordHash, new Date().toISOString()]
    );
  } else {
    adminId = existingAdmin.rows[0].id;
    await db.query('UPDATE admins SET password_hash = $1 WHERE id = $2', [passwordHash, adminId]);
  }

  // Seed a ready-to-run GenZ – Romeo & Juliet demo quiz if no quizzes exist yet
  const existingQuizzes = await db.query<{ count: number | string }>(
    'SELECT COUNT(*) AS count FROM quizzes'
  );
  const count = Number(existingQuizzes.rows[0]?.count ?? 0);
  if (count === 0) {
    const quizId = uuidv4();
    const now = new Date().toISOString();
    await db.query(
      `INSERT INTO quizzes (
        id, title, description, room_code, status, current_question_index,
        leaderboard_approved, scoring_config, created_by, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        quizId,
        'GenZ – Romeo & Juliet: Campus Pulse',
        'Live survey estimation showdown by Margazhi Technicals, IIT Madras. Estimate the real student survey numbers!',
        'MARGAZHI27',
        'lobby',
        -1,
        false,
        JSON.stringify(DEFAULT_SCORING_CONFIG),
        adminId,
        now,
        now,
      ]
    );

    const sampleQuestions = [
      {
        prompt: 'What percentage of IITM students prefer Dark Mode over Light Mode across all their apps?',
        question_type: 'percentage',
        correct_answer: 84,
        min_value: 0,
        max_value: 100,
        unit: '%',
        time_limit_seconds: 30,
      },
      {
        prompt: 'What percentage of GenZ respondents admit to checking their phone within 5 minutes of waking up?',
        question_type: 'percentage',
        correct_answer: 78,
        min_value: 0,
        max_value: 100,
        unit: '%',
        time_limit_seconds: 30,
      },
      {
        prompt: 'On average, how many unread messages/notifications does a student have across WhatsApp & Discord right now?',
        question_type: 'number',
        correct_answer: 142,
        min_value: 0,
        max_value: 1000,
        unit: 'msgs',
        time_limit_seconds: 35,
      },
      {
        prompt: 'What percentage of students say they listen to music or lo-fi beats while coding or studying late at night?',
        question_type: 'percentage',
        correct_answer: 69,
        min_value: 0,
        max_value: 100,
        unit: '%',
        time_limit_seconds: 30,
      },
      {
        prompt: 'What percentage of respondents would rather text a friend than make a voice call, even for urgent plans?',
        question_type: 'percentage',
        correct_answer: 73,
        min_value: 0,
        max_value: 100,
        unit: '%',
        time_limit_seconds: 30,
      },
    ];

    for (let i = 0; i < sampleQuestions.length; i++) {
      const q = sampleQuestions[i];
      await db.query(
        `INSERT INTO questions (
          id, quiz_id, order_index, prompt, question_type, correct_answer,
          min_value, max_value, unit, time_limit_seconds, created_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          uuidv4(),
          quizId,
          i,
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
  }
}

async function runCliMigration() {
  const db = createDatabase();
  try {
    await db.initSchema();
    await ensureAdminAndSampleQuiz(db);
    console.log(`[migrate] Schema initialized and seeded successfully (${db.client}).`);
  } finally {
    await db.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('migrate.ts')) {
  runCliMigration().catch((err) => {
    console.error('[migrate] Failed:', err);
    process.exit(1);
  });
}
