import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';

export interface ActiveSession {
  token: string;
  masterKey: Buffer;
  salt: Buffer;
  userName: string;
  email: string;
  role: string;
  createdAt: number;
  expiresAt: number;
}

const sessions = new Map<string, ActiveSession>();
const SESSION_TTL_MS = 1000 * 60 * 60 * 4; // 4 hours max

const unlockAttempts = new Map<string, { count: number; lockedUntil: number }>();
const MAX_ATTEMPTS = 6;
const LOCK_WINDOW_MS = 1000 * 60 * 5; // 5 minutes

export function checkUnlockRateLimit(clientKey: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const record = unlockAttempts.get(clientKey);
  if (!record) return { allowed: true };
  if (record.lockedUntil > now) {
    return { allowed: false, retryAfterSec: Math.ceil((record.lockedUntil - now) / 1000) };
  }
  if (record.count >= MAX_ATTEMPTS) {
    unlockAttempts.delete(clientKey);
  }
  return { allowed: true };
}

export function recordUnlockAttempt(clientKey: string, success: boolean): void {
  if (success) {
    unlockAttempts.delete(clientKey);
    return;
  }
  const now = Date.now();
  const record = unlockAttempts.get(clientKey) ?? { count: 0, lockedUntil: 0 };
  record.count += 1;
  if (record.count >= MAX_ATTEMPTS) {
    record.lockedUntil = now + LOCK_WINDOW_MS;
  }
  unlockAttempts.set(clientKey, record);
}

export function createSession(params: {
  masterKey: Buffer;
  salt: Buffer;
  userName: string;
  email: string;
  role: string;
}): ActiveSession {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const session: ActiveSession = {
    token,
    masterKey: Buffer.from(params.masterKey),
    salt: Buffer.from(params.salt),
    userName: params.userName,
    email: params.email,
    role: params.role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(token, session);
  return session;
}

export function getSession(token: string): ActiveSession | undefined {
  const session = sessions.get(token);
  if (!session) return undefined;
  if (Date.now() > session.expiresAt) {
    destroySession(token);
    return undefined;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return session;
}

export function destroySession(token: string): void {
  const session = sessions.get(token);
  if (!session) return;
  session.masterKey.fill(0);
  session.salt.fill(0);
  sessions.delete(token);
}

export function updateSessionKeys(token: string, newMasterKey: Buffer, newSalt: Buffer): void {
  const session = sessions.get(token);
  if (!session) return;
  session.masterKey.fill(0);
  session.salt.fill(0);
  session.masterKey = Buffer.from(newMasterKey);
  session.salt = Buffer.from(newSalt);
}

export interface AuthedRequest extends Request {
  vaultSession?: ActiveSession;
}

export function requireVaultSession(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesión bloqueada. Desbloquea la bóveda .panal con contraseña y MFA.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const session = getSession(token);
  if (!session) {
    res.status(401).json({ error: 'Sesión expirada o cerrada. Vuelve a autenticar la bóveda .panal.' });
    return;
  }
  req.vaultSession = session;
  next();
}
