import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { DatabaseAdapter } from '../db/database.js';
import { requireAdmin, signAdminToken } from '../middleware/auth.js';
import { AdminRecord } from '../types.js';

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

export function createAuthRoutes(db: DatabaseAdapter): Router {
  const router = Router();

  router.post('/admin/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
      return;
    }

    const { username, password } = parsed.data;
    const result = await db.query<AdminRecord>('SELECT * FROM admins WHERE username = $1', [
      username.trim(),
    ]);

    if (result.rows.length === 0) {
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' });
      return;
    }

    const admin = result.rows[0];
    const valid = await bcrypt.compare(password, admin.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' });
      return;
    }

    const token = signAdminToken(admin.id, admin.username);
    res.json({
      token,
      admin: { id: admin.id, username: admin.username },
    });
  });

  router.get('/admin/me', requireAdmin, (req, res) => {
    res.json({ admin: req.auth });
  });

  return router;
}
