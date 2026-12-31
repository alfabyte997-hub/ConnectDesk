import { Router } from 'express';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import {
  DEFAULT_MEETING_PERMISSIONS,
  ROLES,
  SOCKET_EVENTS,
  createMeetingSchema,
  joinMeetingSchema,
  meetingPermissionsSchema,
  type MeetingPermissions,
  type MeetingSummary,
  type RoleName,
} from '@connectdesk/shared';
import { config } from '../config.js';
import { prisma, logActivity, nextSequenceCode } from '../db.js';
import { asyncHandler, getClientIp, requireAuth, requireRoles, validateBody } from '../middleware.js';
import { getIO } from '../socket.js';

export const meetingsRouter = Router();

meetingsRouter.use(requireAuth);

function parsePermissions(json: unknown): MeetingPermissions {
  const base = { ...DEFAULT_MEETING_PERMISSIONS };
  if (json && typeof json === 'object') {
    const obj = json as Partial<MeetingPermissions>;
    for (const key of Object.keys(base) as Array<keyof MeetingPermissions>) {
      if (typeof obj[key] === 'boolean') base[key] = obj[key]!;
    }
  }
  return base;
}

function toMeetingSummary(m: {
  id: string;
  meetingCode: string;
  title: string;
  description: string | null;
  isPublic: boolean;
  passwordHash: string | null;
  status: 'SCHEDULED' | 'ACTIVE' | 'ENDED';
  maxParticipants: number;
  permissionsJson: unknown;
  startedAt: Date | null;
  endedAt: Date | null;
  createdAt: Date;
  host: { id: string; userCode: string; fullName: string; role: { name: string } };
  _count?: { participants: number };
}): MeetingSummary {
  return {
    id: m.id,
    meetingCode: m.meetingCode,
    title: m.title,
    description: m.description,
    isPublic: m.isPublic,
    hasPassword: Boolean(m.passwordHash),
    status: m.status,
    maxParticipants: m.maxParticipants,
    host: {
      id: m.host.id,
      userCode: m.host.userCode,
      fullName: m.host.fullName,
      role: m.host.role.name as RoleName,
    },
    participantCount: m._count?.participants ?? 0,
    permissions: parsePermissions(m.permissionsJson),
    startedAt: m.startedAt ? m.startedAt.toISOString() : null,
    endedAt: m.endedAt ? m.endedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
  };
}

export function canManageMeeting(role: RoleName, hostId: string, userId: string): boolean {
  return role === ROLES.SUPER_ADMIN || hostId === userId;
}

async function mintLiveKitToken(params: {
  meetingCode: string;
  userId: string;
  userCode: string;
  fullName: string;
  role: RoleName;
  canShareScreen: boolean;
  canMic: boolean;
  canCamera: boolean;
}) {
  const token = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
    identity: params.userId,
    name: `${params.fullName} (${params.userCode})`,
    metadata: JSON.stringify({ userCode: params.userCode, role: params.role }),
    ttl: '4h',
  });

  const sources: TrackSource[] = [];
  if (params.canMic) sources.push(TrackSource.MICROPHONE);
  if (params.canCamera) sources.push(TrackSource.CAMERA);
  if (params.canShareScreen) {
    sources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
  }

  token.addGrant({
    roomJoin: true,
    room: params.meetingCode,
    canPublish: sources.length > 0,
    canSubscribe: true,
    canPublishData: true,
    canPublishSources: sources,
  });

  return token.toJwt();
}

async function canUserShareScreen(
  meeting: { id: string; hostId: string; permissionsJson: unknown },
  userId: string,
  role: RoleName,
): Promise<boolean> {
  if (canManageMeeting(role, meeting.hostId, userId) || role === ROLES.TEACHER) return true;
  const perms = parsePermissions(meeting.permissionsJson);
  if (perms.allowStudentScreenShare) return true;
  const accepted = await prisma.screenSharePermission.findFirst({
    where: {
      meetingId: meeting.id,
      targetUserId: userId,
      status: 'ACCEPTED',
    },
    orderBy: { respondedAt: 'desc' },
  });
  return Boolean(accepted);
}

// List visible meetings
meetingsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const userId = req.auth!.sub;
    const isAdmin = req.auth!.role === ROLES.SUPER_ADMIN;

    const meetings = await prisma.meeting.findMany({
      where: isAdmin
        ? {}
        : {
            OR: [
              { hostId: userId },
              { participants: { some: { userId } } },
              { isPublic: true, status: { in: ['ACTIVE', 'SCHEDULED'] } },
            ],
          },
      include: {
        host: { include: { role: true } },
        _count: { select: { participants: { where: { leftAt: null, removed: false } } } },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 60,
    });

    res.json({ meetings: meetings.map(toMeetingSummary) });
  }),
);

// Create meeting (Teacher or Super Admin)
meetingsRouter.post(
  '/',
  requireRoles(ROLES.TEACHER, ROLES.SUPER_ADMIN),
  validateBody(createMeetingSchema),
  asyncHandler(async (req, res) => {
    const { title, description, password, isPublic, maxParticipants, permissions } = req.body;
    const year = new Date().getFullYear();
    const meetingCode = await nextSequenceCode(
      'meeting_code_seq',
      (n) => `CD-MTG-${year}-${String(n).padStart(4, '0')}`,
    );

    const passwordHash = password ? await argon2.hash(password, { type: argon2.argon2id }) : null;
    const mergedPerms: MeetingPermissions = {
      ...DEFAULT_MEETING_PERMISSIONS,
      ...(permissions || {}),
    };

    const meeting = await prisma.meeting.create({
      data: {
        meetingCode,
        title,
        description: description || null,
        hostId: req.auth!.sub,
        isPublic,
        passwordHash,
        status: 'ACTIVE',
        startedAt: new Date(),
        maxParticipants,
        permissionsJson: mergedPerms as object,
        participants: {
          create: { userId: req.auth!.sub },
        },
      },
      include: {
        host: { include: { role: true } },
        _count: { select: { participants: { where: { leftAt: null, removed: false } } } },
      },
    });

    await logActivity({
      userId: req.auth!.sub,
      action: 'MEETING_CREATED',
      entity: 'Meeting',
      entityId: meeting.id,
      ipAddress: getClientIp(req),
      metadata: { meetingCode: meeting.meetingCode },
    });

    res.status(201).json({ meeting: toMeetingSummary(meeting) });
  }),
);

// Join meeting by Meeting ID (with password / invite check)
meetingsRouter.post(
  '/join',
  validateBody(joinMeetingSchema),
  asyncHandler(async (req, res) => {
    const { meetingCode, password, inviteToken } = req.body;
    const userId = req.auth!.sub;
    const role = req.auth!.role;

    const meeting = await prisma.meeting.findUnique({
      where: { meetingCode: meetingCode.toUpperCase() },
      include: {
        host: { include: { role: true } },
        _count: { select: { participants: { where: { leftAt: null, removed: false } } } },
      },
    });

    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found. Check the Meeting ID.' });
      return;
    }
    if (meeting.status === 'ENDED') {
      res.status(400).json({ error: 'This meeting has already ended.' });
      return;
    }

    const isHostOrAdmin = canManageMeeting(role, meeting.hostId, userId);

    const existingParticipant = await prisma.meetingParticipant.findUnique({
      where: { meetingId_userId: { meetingId: meeting.id, userId } },
    });
    if (existingParticipant?.removed && !isHostOrAdmin) {
      res.status(403).json({ error: 'You were removed from this meeting by the host.' });
      return;
    }

    if (!isHostOrAdmin) {
      let inviteValid = false;
      if (inviteToken) {
        const invite = await prisma.meetingInvitation.findUnique({ where: { token: inviteToken } });
        if (
          invite &&
          invite.meetingId === meeting.id &&
          invite.usedCount < invite.maxUses &&
          (!invite.expiresAt || invite.expiresAt > new Date())
        ) {
          inviteValid = true;
          await prisma.meetingInvitation.update({
            where: { id: invite.id },
            data: { usedCount: { increment: 1 } },
          });
        }
      }

      if (!meeting.isPublic && !inviteValid && !meeting.passwordHash && !existingParticipant) {
        res.status(403).json({ error: 'This is a private meeting. An invitation link is required.' });
        return;
      }

      if (meeting.passwordHash && !inviteValid) {
        if (!password) {
          res.status(401).json({ error: 'Meeting password is required', passwordRequired: true });
          return;
        }
        const ok = await argon2.verify(meeting.passwordHash, password);
        if (!ok) {
          res.status(401).json({ error: 'Incorrect meeting password', passwordRequired: true });
          return;
        }
      }

      if (meeting._count.participants >= meeting.maxParticipants && !existingParticipant) {
        res.status(403).json({ error: 'This meeting has reached its maximum participant limit.' });
        return;
      }
    }

    await prisma.meetingParticipant.upsert({
      where: { meetingId_userId: { meetingId: meeting.id, userId } },
      update: { leftAt: null, joinedAt: new Date() },
      create: { meetingId: meeting.id, userId },
    });

    if (meeting.status === 'SCHEDULED' && isHostOrAdmin) {
      await prisma.meeting.update({
        where: { id: meeting.id },
        data: { status: 'ACTIVE', startedAt: new Date() },
      });
    }

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { role: true } });
    const perms = parsePermissions(meeting.permissionsJson);
    const canShare = await canUserShareScreen(meeting, userId, role);

    const livekitToken = await mintLiveKitToken({
      meetingCode: meeting.meetingCode,
      userId: user.id,
      userCode: user.userCode,
      fullName: user.fullName,
      role,
      canShareScreen: canShare,
      canMic: isHostOrAdmin || perms.allowStudentMic,
      canCamera: isHostOrAdmin || perms.allowStudentCamera,
    });

    await logActivity({
      userId,
      action: 'MEETING_JOINED',
      entity: 'Meeting',
      entityId: meeting.id,
      ipAddress: getClientIp(req),
    });

    res.json({
      meeting: toMeetingSummary(meeting),
      livekit: {
        url: config.livekitPublicUrl,
        token: livekitToken,
        canShareScreen: canShare,
      },
      iceHint: config.turnUrl
        ? { turnUrl: config.turnUrl, hasTurn: true }
        : { turnUrl: null, hasTurn: false },
    });
  }),
);

// Get meeting details
meetingsRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.id);
    const userId = req.auth!.sub;
    const role = req.auth!.role;

    const meeting = await prisma.meeting.findFirst({
      where: { OR: [{ id: meetingId }, { meetingCode: meetingId.toUpperCase() }] },
      include: {
        host: { include: { role: true } },
        _count: { select: { participants: { where: { leftAt: null, removed: false } } } },
        participants: {
          where: { removed: false },
          include: { user: { include: { role: true } } },
          orderBy: { joinedAt: 'asc' },
        },
        screenShareSessions: {
          where: { active: true },
          include: { user: { include: { role: true } } },
          orderBy: { startedAt: 'asc' },
        },
      },
    });

    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }

    const isMember = meeting.participants.some((p) => p.userId === userId);
    if (!isMember && !canManageMeeting(role, meeting.hostId, userId)) {
      res.status(403).json({ error: 'Join this meeting first to access its details.' });
      return;
    }

    const pendingRequests = await prisma.screenSharePermission.findMany({
      where: { meetingId: meeting.id, targetUserId: userId, status: 'PENDING' },
      include: { requester: { select: { id: true, fullName: true, userCode: true } } },
      orderBy: { requestedAt: 'desc' },
    });

    const canShare = await canUserShareScreen(meeting, userId, role);

    res.json({
      meeting: toMeetingSummary(meeting),
      canShareScreen: canShare,
      participants: meeting.participants.map((p) => ({
        userId: p.userId,
        userCode: p.user.userCode,
        fullName: p.user.fullName,
        role: p.user.role.name as RoleName,
        isMuted: p.isMuted,
        isOnline: p.leftAt === null,
        joinedAt: p.joinedAt.toISOString(),
      })),
      screenShares: meeting.screenShareSessions.map((s) => ({
        sessionId: s.id,
        meetingId: s.meetingId,
        userId: s.userId,
        userCode: s.user.userCode,
        fullName: s.user.fullName,
        role: s.user.role.name as RoleName,
        sourceLabel: s.sourceLabel,
        quality: s.quality,
        startedAt: s.startedAt.toISOString(),
      })),
      pendingScreenRequests: pendingRequests,
    });
  }),
);

// Refresh LiveKit token (used when permissions or screen consent change dynamically)
meetingsRouter.post(
  '/:id/token',
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.id);
    const userId = req.auth!.sub;
    const role = req.auth!.role;

    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting || meeting.status === 'ENDED') {
      res.status(404).json({ error: 'Active meeting not found' });
      return;
    }
    const participant = await prisma.meetingParticipant.findUnique({
      where: { meetingId_userId: { meetingId, userId } },
    });
    const isHostOrAdmin = canManageMeeting(role, meeting.hostId, userId);
    if (!isHostOrAdmin && (!participant || participant.removed)) {
      res.status(403).json({ error: 'Not authorized for this meeting' });
      return;
    }

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { role: true } });
    const perms = parsePermissions(meeting.permissionsJson);
    const canShare = await canUserShareScreen(meeting, userId, role);

    const token = await mintLiveKitToken({
      meetingCode: meeting.meetingCode,
      userId: user.id,
      userCode: user.userCode,
      fullName: user.fullName,
      role,
      canShareScreen: canShare,
      canMic: isHostOrAdmin || perms.allowStudentMic,
      canCamera: isHostOrAdmin || perms.allowStudentCamera,
    });

    res.json({ url: config.livekitPublicUrl, token, canShareScreen: canShare });
  }),
);

// End meeting (Host / Super Admin)
meetingsRouter.post(
  '/:id/end',
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.id);
    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }
    if (!canManageMeeting(req.auth!.role, meeting.hostId, req.auth!.sub)) {
      res.status(403).json({ error: 'Only the meeting host or admin can end this meeting' });
      return;
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.meeting.update({ where: { id: meetingId }, data: { status: 'ENDED', endedAt: now } }),
      prisma.meetingParticipant.updateMany({ where: { meetingId, leftAt: null }, data: { leftAt: now } }),
      prisma.screenShareSession.updateMany({
        where: { meetingId, active: true },
        data: { active: false, endedAt: now },
      }),
    ]);

    getIO()?.to(meetingId).emit(SOCKET_EVENTS.MEETING_ENDED, { meetingId });
    await logActivity({
      userId: req.auth!.sub,
      action: 'MEETING_ENDED',
      entity: 'Meeting',
      entityId: meetingId,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  }),
);

// Leave meeting
meetingsRouter.post(
  '/:id/leave',
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.id);
    const userId = req.auth!.sub;
    const now = new Date();

    await prisma.$transaction([
      prisma.meetingParticipant.updateMany({
        where: { meetingId, userId, leftAt: null },
        data: { leftAt: now },
      }),
      prisma.screenShareSession.updateMany({
        where: { meetingId, userId, active: true },
        data: { active: false, endedAt: now },
      }),
    ]);

    res.json({ ok: true });
  }),
);

// Generate invitation link token
meetingsRouter.post(
  '/:id/invite',
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.id);
    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }
    if (!canManageMeeting(req.auth!.role, meeting.hostId, req.auth!.sub)) {
      res.status(403).json({ error: 'Only host or admin can create invitations' });
      return;
    }

    const token = crypto.randomBytes(18).toString('base64url');
    const invite = await prisma.meetingInvitation.create({
      data: {
        meetingId,
        token,
        createdById: req.auth!.sub,
        maxUses: meeting.maxParticipants * 2,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });

    const inviteUrl = `${config.appUrl}/meetings/join?code=${encodeURIComponent(meeting.meetingCode)}&invite=${encodeURIComponent(invite.token)}`;
    res.status(201).json({ token: invite.token, inviteUrl, expiresAt: invite.expiresAt });
  }),
);

// Update meeting permissions
meetingsRouter.patch(
  '/:id/permissions',
  validateBody(meetingPermissionsSchema),
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.id);
    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }
    if (!canManageMeeting(req.auth!.role, meeting.hostId, req.auth!.sub)) {
      res.status(403).json({ error: 'Only host or admin can change meeting permissions' });
      return;
    }

    const nextPerms: MeetingPermissions = {
      ...parsePermissions(meeting.permissionsJson),
      ...req.body,
    };

    await prisma.meeting.update({
      where: { id: meetingId },
      data: { permissionsJson: nextPerms as object },
    });

    getIO()?.to(meetingId).emit(SOCKET_EVENTS.PERMISSIONS_UPDATED, { meetingId, permissions: nextPerms });
    res.json({ permissions: nextPerms });
  }),
);

// Remove participant
meetingsRouter.post(
  '/:id/remove/:userId',
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.id);
    const targetUserId = String(req.params.userId);
    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }
    if (!canManageMeeting(req.auth!.role, meeting.hostId, req.auth!.sub)) {
      res.status(403).json({ error: 'Only host or admin can remove participants' });
      return;
    }
    if (targetUserId === meeting.hostId) {
      res.status(400).json({ error: 'Cannot remove the meeting host' });
      return;
    }

    const now = new Date();
    await prisma.$transaction([
      prisma.meetingParticipant.updateMany({
        where: { meetingId, userId: targetUserId },
        data: { removed: true, leftAt: now },
      }),
      prisma.screenShareSession.updateMany({
        where: { meetingId, userId: targetUserId, active: true },
        data: { active: false, endedAt: now },
      }),
    ]);

    getIO()?.to(`user:${targetUserId}`).emit(SOCKET_EVENTS.PARTICIPANT_REMOVED, { meetingId });
    res.json({ ok: true });
  }),
);

// Shared text history
meetingsRouter.get(
  '/:id/texts',
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.id);
    const userId = req.auth!.sub;
    const isAdmin = req.auth!.role === ROLES.SUPER_ADMIN;

    const participant = await prisma.meetingParticipant.findUnique({
      where: { meetingId_userId: { meetingId, userId } },
    });
    if (!isAdmin && (!participant || participant.removed)) {
      res.status(403).json({ error: 'Join the meeting to view shared text' });
      return;
    }

    const rows = await prisma.sharedText.findMany({
      where: { meetingId, clearedAt: null },
      include: { author: { select: { id: true, fullName: true, userCode: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    res.json({
      texts: rows.map((t) => ({
        id: t.id,
        meetingId: t.meetingId,
        authorId: t.authorId,
        authorName: t.author.fullName,
        authorCode: t.author.userCode,
        content: t.content,
        isLiveBanner: t.isLiveBanner,
        createdAt: t.createdAt.toISOString(),
      })),
    });
  }),
);

// Publish shared text over HTTP (fallback when WebSocket transport is unavailable, e.g. serverless)
meetingsRouter.post(
  '/:id/texts',
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.id);
    const userId = req.auth!.sub;
    const role = req.auth!.role;
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    const isLiveBanner = req.body?.isLiveBanner !== false;

    if (!content || content.length > 4000) {
      res.status(400).json({ error: 'Text must be between 1 and 4000 characters' });
      return;
    }

    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting || meeting.status === 'ENDED') {
      res.status(404).json({ error: 'Active meeting not found' });
      return;
    }

    const isPrivileged =
      role === ROLES.SUPER_ADMIN || role === ROLES.TEACHER || meeting.hostId === userId;
    const perms = parsePermissions(meeting.permissionsJson);
    if (!isPrivileged && !perms.allowStudentLiveText) {
      res.status(403).json({ error: 'Only authorized hosts/teachers can publish live text' });
      return;
    }

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const saved = await prisma.sharedText.create({
      data: { meetingId, authorId: userId, content, isLiveBanner },
    });

    const entry = {
      id: saved.id,
      meetingId,
      authorId: userId,
      authorName: user.fullName,
      authorCode: user.userCode,
      content: saved.content,
      isLiveBanner: saved.isLiveBanner,
      createdAt: saved.createdAt.toISOString(),
    };

    getIO()?.to(meetingId).emit(SOCKET_EVENTS.TEXT_RECEIVED, entry);
    res.status(201).json({ text: entry });
  }),
);
