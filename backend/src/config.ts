import dotenv from 'dotenv';

dotenv.config();

const isProd = process.env.NODE_ENV === 'production';

if (isProd && !process.env.JWT_SECRET) {
  throw new Error('FATAL: JWT_SECRET environment variable must be set in production.');
}

if (isProd && !process.env.ADMIN_PASSWORD) {
  throw new Error('FATAL: ADMIN_PASSWORD environment variable must be set in production.');
}

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  dbClient: (process.env.DATABASE_URL ? 'postgres' : process.env.DB_CLIENT || 'sqlite') as
    | 'postgres'
    | 'sqlite',
  databaseUrl: process.env.DATABASE_URL || '',
  sqlitePath: process.env.SQLITE_PATH || './data/quiz.db',
  jwtSecret: process.env.JWT_SECRET || 'dev-only-margazhi-27-secret-do-not-use-in-prod',
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'Margazhi@27',
};
