import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

export interface AdminTokenPayload {
  role: 'admin';
  adminId: string;
  username: string;
}

export interface ParticipantTokenPayload {
  role: 'participant';
  participantId: string;
  quizId: string;
  teamName: string;
}

export type AuthPayload = AdminTokenPayload | ParticipantTokenPayload;

declare global {
  namespace Express {
    interface Request {
      auth?: AuthPayload;
    }
  }
}

export function signAdminToken(adminId: string, username: string): string {
  const payload: AdminTokenPayload = { role: 'admin', adminId, username };
  return jwt.sign(payload, config.jwtSecret, { expiresIn: '12h' });
}

export function signParticipantToken(
  participantId: string,
  quizId: string,
  teamName: string
): string {
  const payload: ParticipantTokenPayload = {
    role: 'participant',
    participantId,
    quizId,
    teamName,
  };
  return jwt.sign(payload, config.jwtSecret, { expiresIn: '24h' });
}

export function verifyToken(token: string): AuthPayload {
  return jwt.verify(token, config.jwtSecret) as AuthPayload;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Admin authentication required.' });
    return;
  }
  try {
    const payload = verifyToken(token);
    if (payload.role !== 'admin') {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Admin role required.' });
      return;
    }
    req.auth = payload;
    next();
  } catch {
    res.status(401).json({ error: 'INVALID_TOKEN', message: 'Invalid or expired admin token.' });
  }
}

export function requireParticipant(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Participant session token required.' });
    return;
  }
  try {
    const payload = verifyToken(token);
    if (payload.role !== 'participant') {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Participant role required.' });
      return;
    }
    req.auth = payload;
    next();
  } catch {
    res
      .status(401)
      .json({ error: 'INVALID_TOKEN', message: 'Invalid or expired participant token.' });
  }
}
