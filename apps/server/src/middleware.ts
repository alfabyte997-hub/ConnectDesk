import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import type { ZodTypeAny } from 'zod';
import type { RoleName } from '@connectdesk/shared';
import { config } from './config.js';
import { prisma } from './db.js';

export interface AuthPayload {
  sub: string;
  userCode: string;
  role: RoleName;
  sid: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthPayload;
    }
  }
}

export function signAccessToken(payload: AuthPayload): string {
  return jwt.sign(payload, config.jwtAccessSecret, {
    expiresIn: config.accessTokenTtl as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AuthPayload {
  return jwt.verify(token, config.jwtAccessSecret) as AuthPayload;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') return forwarded.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again shortly.' },
});

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Rate limit exceeded. Slow down and retry.' },
});

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const payload = verifyAccessToken(token);
    const [user, session] = await Promise.all([
      prisma.user.findUnique({ where: { id: payload.sub }, include: { role: true } }),
      prisma.userSession.findUnique({ where: { id: payload.sid } }),
    ]);

    if (!user || user.status !== 'ACTIVE') {
      res.status(401).json({ error: 'Account unavailable or disabled' });
      return;
    }
    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      res.status(401).json({ error: 'Session expired or revoked' });
      return;
    }

    req.auth = {
      sub: user.id,
      userCode: user.userCode,
      role: user.role.name as RoleName,
      sid: session.id,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired access token' });
  }
}

export function requireRoles(...roles: RoleName[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!roles.includes(req.auth.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }
    next();
  };
}

export function validateBody<T extends ZodTypeAny>(schema: T) {
  return (req: Request, res: Response, next: NextFunction) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message || 'Validation failed',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: string }).code;
    if (code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'Uploaded file exceeds the configured size limit' });
      return;
    }
    if (code === 'P2002') {
      res.status(409).json({ error: 'A record with that unique value already exists' });
      return;
    }
    if (code === 'P2025') {
      res.status(404).json({ error: 'Requested record was not found' });
      return;
    }
  }
  const status = (err as { status?: number })?.status ?? 500;
  const message =
    status < 500
      ? (err as Error)?.message || 'Request failed'
      : config.isProd
        ? 'Internal server error'
        : (err as Error)?.message || 'Internal server error';
  if (status >= 500) console.error('[ServerError]', err);
  res.status(status).json({ error: message });
}
