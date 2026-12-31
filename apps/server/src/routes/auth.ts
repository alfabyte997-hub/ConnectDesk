import { Router, type Response } from 'express';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import {
  ROLES,
  registerSchema,
  loginSchema,
  changePasswordSchema,
  recoverPasswordSchema,
} from '@connectdesk/shared';
import { config } from '../config.js';
import { prisma, toPublicUser, getSystemSettings, logActivity, nextSequenceCode } from '../db.js';
import {
  asyncHandler,
  authRateLimiter,
  getClientIp,
  requireAuth,
  signAccessToken,
  validateBody,
} from '../middleware.js';

export const authRouter = Router();

const REFRESH_COOKIE = 'cd_refresh';

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function setRefreshCookie(res: Response, rawToken: string) {
  res.cookie(REFRESH_COOKIE, rawToken, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSecure ? 'none' : 'lax',
    path: '/api/auth',
    maxAge: config.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
  });
}

async function createSession(userId: string, ip: string, userAgent?: string) {
  const rawRefresh = crypto.randomBytes(48).toString('base64url');
  const expiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);
  const session = await prisma.userSession.create({
    data: {
      userId,
      tokenHash: hashToken(rawRefresh),
      ipAddress: ip,
      userAgent: userAgent?.slice(0, 250),
      expiresAt,
    },
  });
  return { session, rawRefresh };
}

function generateRecoveryCode(): string {
  const hex = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

// Public configuration (branding, registration toggle, limits)
authRouter.get(
  '/config',
  asyncHandler(async (_req, res) => {
    const settings = await getSystemSettings();
    res.json(settings);
  }),
);

// Self registration (respects admin toggle)
authRouter.post(
  '/register',
  authRateLimiter,
  validateBody(registerSchema),
  asyncHandler(async (req, res) => {
    const settings = await getSystemSettings();
    if (!settings.publicRegistrationEnabled) {
      res.status(403).json({
        error: 'Public registration is currently disabled. Contact your administrator.',
      });
      return;
    }

    const { fullName, username, password, email, phone } = req.body;
    const existing = await prisma.user.findUnique({ where: { username } });
    if (existing) {
      res.status(409).json({ error: 'Username is already taken' });
      return;
    }
    if (email) {
      const emailTaken = await prisma.user.findUnique({ where: { email } });
      if (emailTaken) {
        res.status(409).json({ error: 'Email is already linked to another account' });
        return;
      }
    }

    const studentRole = await prisma.role.upsert({
      where: { name: ROLES.STUDENT },
      update: {},
      create: { name: ROLES.STUDENT, description: 'Meeting participant with consent-based sharing' },
    });

    const userCode = await nextSequenceCode('user_code_seq', (n) => `CD${n}`);
    const recoveryCode = generateRecoveryCode();
    const [passwordHash, recoveryCodeHash] = await Promise.all([
      argon2.hash(password, { type: argon2.argon2id }),
      argon2.hash(recoveryCode.replaceAll('-', ''), { type: argon2.argon2id }),
    ]);

    const user = await prisma.user.create({
      data: {
        userCode,
        fullName,
        username,
        passwordHash,
        recoveryCodeHash,
        email: email || null,
        phone: phone || null,
        roleId: studentRole.id,
        status: 'ACTIVE',
        lastLoginAt: new Date(),
      },
      include: { role: true },
    });

    const ip = getClientIp(req);
    const { session, rawRefresh } = await createSession(user.id, ip, req.headers['user-agent']);
    const accessToken = signAccessToken({
      sub: user.id,
      userCode: user.userCode,
      role: user.role.name as 'STUDENT' | 'TEACHER' | 'SUPER_ADMIN',
      sid: session.id,
    });

    setRefreshCookie(res, rawRefresh);
    await logActivity({
      userId: user.id,
      action: 'AUTH_REGISTER',
      entity: 'User',
      entityId: user.id,
      ipAddress: ip,
      metadata: { userCode: user.userCode },
    });

    res.status(201).json({
      user: toPublicUser(user),
      accessToken,
      refreshToken: rawRefresh,
      recoveryCode,
    });
  }),
);

// Login with User ID (CD100001) or Username
authRouter.post(
  '/login',
  authRateLimiter,
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { identifier, password } = req.body;
    const ip = getClientIp(req);
    const normalizedLower = identifier.toLowerCase();
    const normalizedUpper = identifier.toUpperCase();

    const user = await prisma.user.findFirst({
      where: {
        OR: [{ username: normalizedLower }, { userCode: normalizedUpper }],
      },
      include: { role: true },
    });

    if (!user) {
      await logActivity({
        action: 'AUTH_LOGIN_FAILED',
        ipAddress: ip,
        metadata: { identifier: normalizedLower },
      });
      res.status(401).json({ error: 'Invalid User ID / username or password' });
      return;
    }

    const valid = await argon2.verify(user.passwordHash, password);
    if (!valid) {
      await logActivity({
        userId: user.id,
        action: 'AUTH_LOGIN_FAILED',
        entity: 'User',
        entityId: user.id,
        ipAddress: ip,
      });
      res.status(401).json({ error: 'Invalid User ID / username or password' });
      return;
    }

    if (user.status !== 'ACTIVE') {
      res.status(403).json({ error: 'This account has been disabled by an administrator' });
      return;
    }

    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const { session, rawRefresh } = await createSession(user.id, ip, req.headers['user-agent']);
    const accessToken = signAccessToken({
      sub: user.id,
      userCode: user.userCode,
      role: user.role.name as 'STUDENT' | 'TEACHER' | 'SUPER_ADMIN',
      sid: session.id,
    });

    setRefreshCookie(res, rawRefresh);
    await logActivity({
      userId: user.id,
      action: 'AUTH_LOGIN',
      entity: 'User',
      entityId: user.id,
      ipAddress: ip,
    });

    res.json({
      user: toPublicUser({ ...user, lastLoginAt: new Date() }),
      accessToken,
      refreshToken: rawRefresh,
    });
  }),
);

// Refresh token rotation (cookie for web, body fallback for Electron desktop safeStorage)
authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const rawRefresh =
      (req.cookies?.[REFRESH_COOKIE] as string | undefined) ||
      (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);

    if (!rawRefresh) {
      res.status(401).json({ error: 'Refresh token missing' });
      return;
    }

    const session = await prisma.userSession.findUnique({
      where: { tokenHash: hashToken(rawRefresh) },
      include: { user: { include: { role: true } } },
    });

    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
      res.status(401).json({ error: 'Session expired or revoked' });
      return;
    }

    if (session.user.status !== 'ACTIVE') {
      res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
      res.status(403).json({ error: 'Account disabled' });
      return;
    }

    const newRawRefresh = crypto.randomBytes(48).toString('base64url');
    const newExpiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 24 * 60 * 60 * 1000);

    await prisma.userSession.update({
      where: { id: session.id },
      data: {
        tokenHash: hashToken(newRawRefresh),
        lastActiveAt: new Date(),
        expiresAt: newExpiresAt,
        ipAddress: getClientIp(req),
      },
    });

    const accessToken = signAccessToken({
      sub: session.user.id,
      userCode: session.user.userCode,
      role: session.user.role.name as 'STUDENT' | 'TEACHER' | 'SUPER_ADMIN',
      sid: session.id,
    });

    setRefreshCookie(res, newRawRefresh);
    res.json({
      user: toPublicUser(session.user),
      accessToken,
      refreshToken: newRawRefresh,
    });
  }),
);

// Logout
authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const rawRefresh =
      (req.cookies?.[REFRESH_COOKIE] as string | undefined) ||
      (typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : undefined);

    if (rawRefresh) {
      const session = await prisma.userSession.findUnique({
        where: { tokenHash: hashToken(rawRefresh) },
      });
      if (session && !session.revokedAt) {
        await prisma.userSession.update({
          where: { id: session.id },
          data: { revokedAt: new Date() },
        });
        await logActivity({
          userId: session.userId,
          action: 'AUTH_LOGOUT',
          entity: 'UserSession',
          entityId: session.id,
          ipAddress: getClientIp(req),
        });
      }
    }
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
    res.json({ ok: true });
  }),
);

// Current authenticated user
authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: req.auth!.sub },
      include: { role: true },
    });
    const settings = await getSystemSettings();
    res.json({ user: toPublicUser(user), config: settings });
  }),
);

// Change password (revokes all other sessions)
authRouter.post(
  '/change-password',
  requireAuth,
  validateBody(changePasswordSchema),
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.sub } });
    const valid = await argon2.verify(user.passwordHash, currentPassword);
    if (!valid) {
      res.status(400).json({ error: 'Current password is incorrect' });
      return;
    }

    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id });
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash } }),
      prisma.userSession.updateMany({
        where: { userId: user.id, id: { not: req.auth!.sid }, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await logActivity({
      userId: user.id,
      action: 'AUTH_PASSWORD_CHANGED',
      entity: 'User',
      entityId: user.id,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, message: 'Password updated. Other active sessions were signed out.' });
  }),
);

// Regenerate recovery code (requires auth)
authRouter.post(
  '/recovery-code',
  requireAuth,
  asyncHandler(async (req, res) => {
    const recoveryCode = generateRecoveryCode();
    const recoveryCodeHash = await argon2.hash(recoveryCode.replaceAll('-', ''), {
      type: argon2.argon2id,
    });
    await prisma.user.update({
      where: { id: req.auth!.sub },
      data: { recoveryCodeHash },
    });
    await logActivity({
      userId: req.auth!.sub,
      action: 'AUTH_RECOVERY_CODE_ROTATED',
      entity: 'User',
      entityId: req.auth!.sub,
      ipAddress: getClientIp(req),
    });
    res.json({ recoveryCode });
  }),
);

// Email-less password recovery using one-time recovery code
authRouter.post(
  '/recover',
  authRateLimiter,
  validateBody(recoverPasswordSchema),
  asyncHandler(async (req, res) => {
    const { identifier, recoveryCode, newPassword } = req.body;
    const normalizedLower = identifier.toLowerCase();
    const normalizedUpper = identifier.toUpperCase();

    const user = await prisma.user.findFirst({
      where: { OR: [{ username: normalizedLower }, { userCode: normalizedUpper }] },
    });

    if (!user || !user.recoveryCodeHash) {
      res.status(400).json({ error: 'Invalid account or recovery code' });
      return;
    }

    const cleanCode = recoveryCode.replaceAll('-', '').replaceAll(/\s+/g, '').toUpperCase();
    const valid = await argon2.verify(user.recoveryCodeHash, cleanCode);
    if (!valid) {
      res.status(400).json({ error: 'Invalid account or recovery code' });
      return;
    }

    const nextRecoveryCode = generateRecoveryCode();
    const [passwordHash, nextRecoveryHash] = await Promise.all([
      argon2.hash(newPassword, { type: argon2.argon2id }),
      argon2.hash(nextRecoveryCode.replaceAll('-', ''), { type: argon2.argon2id }),
    ]);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash, recoveryCodeHash: nextRecoveryHash },
      }),
      prisma.userSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);

    await logActivity({
      userId: user.id,
      action: 'AUTH_PASSWORD_RECOVERED',
      entity: 'User',
      entityId: user.id,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, recoveryCode: nextRecoveryCode });
  }),
);
