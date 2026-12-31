import { Router } from 'express';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import {
  ROLES,
  adminCreateUserSchema,
  adminUpdateUserSchema,
  updateProfileSchema,
  updateSettingsSchema,
} from '@connectdesk/shared';
import { prisma, toPublicUser, getSystemSettings, logActivity, nextSequenceCode } from '../db.js';
import { asyncHandler, getClientIp, requireAuth, requireRoles, validateBody } from '../middleware.js';

export const usersRouter = Router();

usersRouter.use(requireAuth);

// Update own profile
usersRouter.patch(
  '/me',
  validateBody(updateProfileSchema),
  asyncHandler(async (req, res) => {
    const { fullName, email, phone } = req.body;
    const updated = await prisma.user.update({
      where: { id: req.auth!.sub },
      data: {
        ...(fullName !== undefined ? { fullName } : {}),
        ...(email !== undefined ? { email: email || null } : {}),
        ...(phone !== undefined ? { phone: phone || null } : {}),
      },
      include: { role: true },
    });
    res.json({ user: toPublicUser(updated) });
  }),
);

// Own session & login history
usersRouter.get(
  '/me/sessions',
  asyncHandler(async (req, res) => {
    const sessions = await prisma.userSession.findMany({
      where: { userId: req.auth!.sub },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        lastActiveAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
    res.json({
      sessions: sessions.map((s) => ({
        ...s,
        isCurrent: s.id === req.auth!.sid,
      })),
    });
  }),
);

usersRouter.delete(
  '/me/sessions/:id',
  asyncHandler(async (req, res) => {
    const session = await prisma.userSession.findUnique({ where: { id: String(req.params.id) } });
    if (!session || session.userId !== req.auth!.sub) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    await prisma.userSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    res.json({ ok: true });
  }),
);

// ==================== SUPER ADMIN ROUTES ====================

usersRouter.get(
  '/admin/stats',
  requireRoles(ROLES.SUPER_ADMIN),
  asyncHandler(async (_req, res) => {
    const [totalUsers, activeUsers, totalMeetings, activeMeetings, totalFiles, activeShares] =
      await Promise.all([
        prisma.user.count(),
        prisma.user.count({ where: { status: 'ACTIVE' } }),
        prisma.meeting.count(),
        prisma.meeting.count({ where: { status: 'ACTIVE' } }),
        prisma.sharedFile.count(),
        prisma.screenShareSession.count({ where: { active: true } }),
      ]);
    res.json({ totalUsers, activeUsers, totalMeetings, activeMeetings, totalFiles, activeShares });
  }),
);

usersRouter.get(
  '/admin/list',
  requireRoles(ROLES.SUPER_ADMIN),
  asyncHandler(async (req, res) => {
    const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const roleFilter = typeof req.query.role === 'string' ? req.query.role.trim() : '';
    const users = await prisma.user.findMany({
      where: {
        ...(roleFilter ? { role: { name: roleFilter } } : {}),
        ...(search
          ? {
              OR: [
                { fullName: { contains: search, mode: 'insensitive' } },
                { username: { contains: search, mode: 'insensitive' } },
                { userCode: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: { role: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    res.json({ users: users.map(toPublicUser) });
  }),
);

usersRouter.post(
  '/admin',
  requireRoles(ROLES.SUPER_ADMIN),
  validateBody(adminCreateUserSchema),
  asyncHandler(async (req, res) => {
    const { fullName, username, password, role, email, phone } = req.body;
    const roleRow = await prisma.role.upsert({
      where: { name: role },
      update: {},
      create: { name: role, description: `${role} role` },
    });

    const userCode = await nextSequenceCode('user_code_seq', (n) => `CD${n}`);
    const recoveryHex = crypto.randomBytes(6).toString('hex').toUpperCase();
    const recoveryCode = `${recoveryHex.slice(0, 4)}-${recoveryHex.slice(4, 8)}-${recoveryHex.slice(8, 12)}`;
    const [passwordHash, recoveryCodeHash] = await Promise.all([
      argon2.hash(password, { type: argon2.argon2id }),
      argon2.hash(recoveryHex, { type: argon2.argon2id }),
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
        roleId: roleRow.id,
        status: 'ACTIVE',
      },
      include: { role: true },
    });

    await logActivity({
      userId: req.auth!.sub,
      action: 'ADMIN_USER_CREATED',
      entity: 'User',
      entityId: user.id,
      ipAddress: getClientIp(req),
      metadata: { userCode: user.userCode, role },
    });

    res.status(201).json({ user: toPublicUser(user), recoveryCode });
  }),
);

usersRouter.patch(
  '/admin/:id',
  requireRoles(ROLES.SUPER_ADMIN),
  validateBody(adminUpdateUserSchema),
  asyncHandler(async (req, res) => {
    const targetId = String(req.params.id);
    const { fullName, role, status, email, phone, resetPassword } = req.body;

    if (targetId === req.auth!.sub && status === 'DISABLED') {
      res.status(400).json({ error: 'You cannot disable your own account' });
      return;
    }

    const data: Record<string, unknown> = {};
    if (fullName !== undefined) data.fullName = fullName;
    if (email !== undefined) data.email = email || null;
    if (phone !== undefined) data.phone = phone || null;
    if (status !== undefined) data.status = status;
    if (role !== undefined) {
      const roleRow = await prisma.role.upsert({
        where: { name: role },
        update: {},
        create: { name: role, description: `${role} role` },
      });
      data.roleId = roleRow.id;
    }
    if (resetPassword) {
      data.passwordHash = await argon2.hash(resetPassword, { type: argon2.argon2id });
    }

    const updated = await prisma.user.update({
      where: { id: targetId },
      data,
      include: { role: true },
    });

    if (status === 'DISABLED' || resetPassword) {
      await prisma.userSession.updateMany({
        where: { userId: targetId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await logActivity({
      userId: req.auth!.sub,
      action: 'ADMIN_USER_UPDATED',
      entity: 'User',
      entityId: targetId,
      ipAddress: getClientIp(req),
      metadata: { role, status, passwordReset: Boolean(resetPassword) },
    });

    res.json({ user: toPublicUser(updated) });
  }),
);

usersRouter.get(
  '/admin/logs',
  requireRoles(ROLES.SUPER_ADMIN),
  asyncHandler(async (_req, res) => {
    const logs = await prisma.activityLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        user: { select: { userCode: true, fullName: true } },
      },
    });
    res.json({ logs });
  }),
);

usersRouter.get(
  '/admin/settings',
  requireRoles(ROLES.SUPER_ADMIN),
  asyncHandler(async (_req, res) => {
    const settings = await getSystemSettings();
    res.json(settings);
  }),
);

usersRouter.patch(
  '/admin/settings',
  requireRoles(ROLES.SUPER_ADMIN),
  validateBody(updateSettingsSchema),
  asyncHandler(async (req, res) => {
    const { appName, publicRegistrationEnabled, maxFileSizeMb, defaultScreenQuality } = req.body;
    const updates: Array<[string, string]> = [];
    if (appName !== undefined) updates.push(['app_name', appName]);
    if (publicRegistrationEnabled !== undefined) {
      updates.push(['public_registration_enabled', String(publicRegistrationEnabled)]);
    }
    if (maxFileSizeMb !== undefined) updates.push(['max_file_size_mb', String(maxFileSizeMb)]);
    if (defaultScreenQuality !== undefined) {
      updates.push(['default_screen_quality', defaultScreenQuality]);
    }

    for (const [key, value] of updates) {
      await prisma.systemSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
      });
    }

    await logActivity({
      userId: req.auth!.sub,
      action: 'ADMIN_SETTINGS_UPDATED',
      entity: 'SystemSetting',
      ipAddress: getClientIp(req),
      metadata: req.body,
    });

    res.json(await getSystemSettings());
  }),
);
