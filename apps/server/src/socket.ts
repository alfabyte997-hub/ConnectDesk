import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import {
  DEFAULT_MEETING_PERMISSIONS,
  ROLES,
  SOCKET_EVENTS,
  publishTextSchema,
  screenRequestSchema,
  screenRespondSchema,
  type MeetingPermissions,
  type RoleName,
} from '@connectdesk/shared';
import { config } from './config.js';
import { prisma, logActivity } from './db.js';
import { verifyAccessToken } from './middleware.js';

let ioInstance: Server | null = null;

export function getIO(): Server | null {
  return ioInstance;
}

interface SocketUser {
  id: string;
  userCode: string;
  fullName: string;
  role: RoleName;
}

declare module 'socket.io' {
  interface SocketData {
    user?: SocketUser;
    meetingId?: string;
  }
}

async function emitParticipants(io: Server, meetingId: string) {
  const rows = await prisma.meetingParticipant.findMany({
    where: { meetingId, removed: false },
    include: { user: { include: { role: true } } },
    orderBy: { joinedAt: 'asc' },
  });
  io.to(meetingId).emit(SOCKET_EVENTS.PARTICIPANTS_UPDATED, {
    meetingId,
    participants: rows.map((p) => ({
      userId: p.userId,
      userCode: p.user.userCode,
      fullName: p.user.fullName,
      role: p.user.role.name as RoleName,
      isMuted: p.isMuted,
      isOnline: p.leftAt === null,
      joinedAt: p.joinedAt.toISOString(),
    })),
  });
}

async function emitScreenList(io: Server, meetingId: string) {
  const sessions = await prisma.screenShareSession.findMany({
    where: { meetingId, active: true },
    include: { user: { include: { role: true } } },
    orderBy: { startedAt: 'asc' },
  });
  io.to(meetingId).emit(SOCKET_EVENTS.SCREEN_LIST_UPDATED, {
    meetingId,
    screenShares: sessions.map((s) => ({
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
  });
}

function getMeetingPerms(raw: unknown): MeetingPermissions {
  return { ...DEFAULT_MEETING_PERMISSIONS, ...(raw && typeof raw === 'object' ? (raw as object) : {}) };
}

export function initSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: config.corsOrigins,
      credentials: true,
    },
    maxHttpBufferSize: 1_000_000,
  });

  // Authenticate every WebSocket connection with the short-lived JWT access token
  io.use(async (socket, next) => {
    try {
      const token =
        (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token) ||
        (socket.handshake.headers.authorization?.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice(7).trim()
          : '');
      if (!token) {
        next(new Error('Authentication required'));
        return;
      }
      const payload = verifyAccessToken(token);
      const [user, session] = await Promise.all([
        prisma.user.findUnique({ where: { id: payload.sub }, include: { role: true } }),
        prisma.userSession.findUnique({ where: { id: payload.sid } }),
      ]);
      if (!user || user.status !== 'ACTIVE' || !session || session.revokedAt || session.expiresAt < new Date()) {
        next(new Error('Invalid session'));
        return;
      }
      socket.data.user = {
        id: user.id,
        userCode: user.userCode,
        fullName: user.fullName,
        role: user.role.name as RoleName,
      };
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user!;
    socket.join(`user:${user.id}`);

    // Join meeting signaling room
    socket.on(SOCKET_EVENTS.JOIN_ROOM, async (payload: { meetingId?: string }) => {
      const meetingId = payload?.meetingId;
      if (!meetingId) return;

      const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
      if (!meeting || meeting.status === 'ENDED') {
        socket.emit(SOCKET_EVENTS.ERROR, { error: 'Meeting is unavailable or ended' });
        return;
      }

      const isHostOrAdmin = user.role === ROLES.SUPER_ADMIN || meeting.hostId === user.id;
      const participant = await prisma.meetingParticipant.findUnique({
        where: { meetingId_userId: { meetingId, userId: user.id } },
      });

      if (!isHostOrAdmin && (!participant || participant.removed)) {
        socket.emit(SOCKET_EVENTS.ERROR, { error: 'Join the meeting via API before connecting' });
        return;
      }

      if (socket.data.meetingId && socket.data.meetingId !== meetingId) {
        socket.leave(socket.data.meetingId);
      }

      await prisma.meetingParticipant.upsert({
        where: { meetingId_userId: { meetingId, userId: user.id } },
        update: { leftAt: null },
        create: { meetingId, userId: user.id },
      });

      socket.join(meetingId);
      socket.data.meetingId = meetingId;
      await Promise.all([emitParticipants(io, meetingId), emitScreenList(io, meetingId)]);
    });

    socket.on(SOCKET_EVENTS.LEAVE_ROOM, async (payload: { meetingId?: string }) => {
      const meetingId = payload?.meetingId || socket.data.meetingId;
      if (!meetingId) return;
      socket.leave(meetingId);
      socket.data.meetingId = undefined;

      const now = new Date();
      await prisma.$transaction([
        prisma.meetingParticipant.updateMany({
          where: { meetingId, userId: user.id, leftAt: null },
          data: { leftAt: now },
        }),
        prisma.screenShareSession.updateMany({
          where: { meetingId, userId: user.id, active: true },
          data: { active: false, endedAt: now },
        }),
      ]);
      await Promise.all([emitParticipants(io, meetingId), emitScreenList(io, meetingId)]);
    });

    // Host mute control
    socket.on(SOCKET_EVENTS.MUTE_PARTICIPANT, async (payload: { meetingId?: string; targetUserId?: string; muted?: boolean }) => {
      if (!payload?.meetingId || !payload?.targetUserId) return;
      const meeting = await prisma.meeting.findUnique({ where: { id: payload.meetingId } });
      if (!meeting) return;
      if (user.role !== ROLES.SUPER_ADMIN && meeting.hostId !== user.id) {
        socket.emit(SOCKET_EVENTS.ERROR, { error: 'Only host or admin can mute participants' });
        return;
      }
      const isMuted = Boolean(payload.muted ?? true);
      await prisma.meetingParticipant.updateMany({
        where: { meetingId: meeting.id, userId: payload.targetUserId },
        data: { isMuted },
      });
      io.to(`user:${payload.targetUserId}`).emit(SOCKET_EVENTS.MUTED_BY_HOST, {
        meetingId: meeting.id,
        muted: isMuted,
      });
      await emitParticipants(io, meeting.id);
    });

    // Teacher requests a student's screen (strict explicit consent)
    socket.on(SOCKET_EVENTS.SCREEN_REQUEST, async (raw) => {
      const parsed = screenRequestSchema.safeParse(raw);
      if (!parsed.success) {
        socket.emit(SOCKET_EVENTS.ERROR, { error: parsed.error.issues[0]?.message || 'Invalid request' });
        return;
      }
      const { meetingId, targetUserId, message } = parsed.data;
      const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
      if (!meeting) return;

      if (user.role !== ROLES.SUPER_ADMIN && user.role !== ROLES.TEACHER && meeting.hostId !== user.id) {
        socket.emit(SOCKET_EVENTS.ERROR, { error: 'Only teachers or hosts can request a screen' });
        return;
      }

      const permission = await prisma.screenSharePermission.create({
        data: {
          meetingId,
          requesterId: user.id,
          targetUserId,
          message: message || `${user.fullName} requested to view your screen.`,
          status: 'PENDING',
        },
      });

      io.to(`user:${targetUserId}`).emit(SOCKET_EVENTS.SCREEN_REQUEST_RECEIVED, {
        permissionId: permission.id,
        meetingId,
        requesterId: user.id,
        requesterName: user.fullName,
        requesterCode: user.userCode,
        message: permission.message,
        requestedAt: permission.requestedAt.toISOString(),
      });

      await logActivity({
        userId: user.id,
        action: 'SCREEN_REQUESTED',
        entity: 'ScreenSharePermission',
        entityId: permission.id,
        metadata: { meetingId, targetUserId },
      });
    });

    // Student accepts or declines screen request
    socket.on(SOCKET_EVENTS.SCREEN_RESPOND, async (raw) => {
      const parsed = screenRespondSchema.safeParse(raw);
      if (!parsed.success) return;

      const perm = await prisma.screenSharePermission.findUnique({
        where: { id: parsed.data.permissionId },
      });
      if (!perm || perm.targetUserId !== user.id || perm.status !== 'PENDING') return;

      const nextStatus = parsed.data.accepted ? 'ACCEPTED' : 'DECLINED';
      await prisma.screenSharePermission.update({
        where: { id: perm.id },
        data: { status: nextStatus, respondedAt: new Date() },
      });

      io.to(`user:${perm.requesterId}`).emit(SOCKET_EVENTS.SCREEN_PERMISSION_UPDATED, {
        permissionId: perm.id,
        meetingId: perm.meetingId,
        targetUserId: user.id,
        targetName: user.fullName,
        targetCode: user.userCode,
        status: nextStatus,
      });

      await logActivity({
        userId: user.id,
        action: parsed.data.accepted ? 'SCREEN_REQUEST_ACCEPTED' : 'SCREEN_REQUEST_DECLINED',
        entity: 'ScreenSharePermission',
        entityId: perm.id,
        metadata: { meetingId: perm.meetingId },
      });
    });

    // Register active screen share session metadata
    socket.on(SOCKET_EVENTS.SCREEN_STARTED, async (payload: { meetingId?: string; sourceLabel?: string; quality?: string }) => {
      const meetingId = payload?.meetingId || socket.data.meetingId;
      if (!meetingId) return;
      const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
      if (!meeting) return;

      const isPrivileged =
        user.role === ROLES.SUPER_ADMIN || user.role === ROLES.TEACHER || meeting.hostId === user.id;
      const perms = getMeetingPerms(meeting.permissionsJson);
      if (!isPrivileged && !perms.allowStudentScreenShare) {
        const consent = await prisma.screenSharePermission.findFirst({
          where: { meetingId, targetUserId: user.id, status: 'ACCEPTED' },
        });
        if (!consent) {
          socket.emit(SOCKET_EVENTS.ERROR, { error: 'Screen sharing requires permission from the host' });
          return;
        }
      }

      await prisma.screenShareSession.updateMany({
        where: { meetingId, userId: user.id, active: true },
        data: { active: false, endedAt: new Date() },
      });

      await prisma.screenShareSession.create({
        data: {
          meetingId,
          userId: user.id,
          sourceLabel: (payload.sourceLabel || 'Screen').slice(0, 80),
          quality: payload.quality || 'balanced',
          active: true,
        },
      });

      await emitScreenList(io, meetingId);
    });

    socket.on(SOCKET_EVENTS.SCREEN_STOPPED, async (payload: { meetingId?: string }) => {
      const meetingId = payload?.meetingId || socket.data.meetingId;
      if (!meetingId) return;

      await prisma.screenShareSession.updateMany({
        where: { meetingId, userId: user.id, active: true },
        data: { active: false, endedAt: new Date() },
      });
      await emitScreenList(io, meetingId);
    });

    // Host/Teacher revokes a participant's screen share
    socket.on(SOCKET_EVENTS.SCREEN_REVOKE, async (payload: { meetingId?: string; targetUserId?: string }) => {
      if (!payload?.meetingId || !payload?.targetUserId) return;
      const meeting = await prisma.meeting.findUnique({ where: { id: payload.meetingId } });
      if (!meeting) return;
      if (user.role !== ROLES.SUPER_ADMIN && user.role !== ROLES.TEACHER && meeting.hostId !== user.id) {
        socket.emit(SOCKET_EVENTS.ERROR, { error: 'Only host or teacher can revoke screen sharing' });
        return;
      }

      await prisma.$transaction([
        prisma.screenShareSession.updateMany({
          where: { meetingId: meeting.id, userId: payload.targetUserId, active: true },
          data: { active: false, endedAt: new Date() },
        }),
        prisma.screenSharePermission.updateMany({
          where: { meetingId: meeting.id, targetUserId: payload.targetUserId, status: 'ACCEPTED' },
          data: { status: 'REVOKED', respondedAt: new Date() },
        }),
      ]);

      io.to(`user:${payload.targetUserId}`).emit(SOCKET_EVENTS.SCREEN_REVOKE, {
        meetingId: meeting.id,
      });
      await emitScreenList(io, meeting.id);
    });

    // Live Unicode text sharing (Marathi, Hindi, English, etc.)
    socket.on(SOCKET_EVENTS.TEXT_PUBLISH, async (raw) => {
      const parsed = publishTextSchema.safeParse(raw);
      if (!parsed.success) {
        socket.emit(SOCKET_EVENTS.ERROR, { error: parsed.error.issues[0]?.message || 'Invalid text' });
        return;
      }
      const { meetingId, content, isLiveBanner } = parsed.data;
      const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
      if (!meeting || meeting.status === 'ENDED') return;

      const isPrivileged =
        user.role === ROLES.SUPER_ADMIN || user.role === ROLES.TEACHER || meeting.hostId === user.id;
      const perms = getMeetingPerms(meeting.permissionsJson);
      if (!isPrivileged && !perms.allowStudentLiveText) {
        socket.emit(SOCKET_EVENTS.ERROR, { error: 'Only authorized hosts/teachers can publish live text' });
        return;
      }

      const saved = await prisma.sharedText.create({
        data: { meetingId, authorId: user.id, content, isLiveBanner },
      });

      io.to(meetingId).emit(SOCKET_EVENTS.TEXT_RECEIVED, {
        id: saved.id,
        meetingId,
        authorId: user.id,
        authorName: user.fullName,
        authorCode: user.userCode,
        content: saved.content,
        isLiveBanner: saved.isLiveBanner,
        createdAt: saved.createdAt.toISOString(),
      });
    });

    socket.on(SOCKET_EVENTS.TEXT_CLEAR, async (payload: { meetingId?: string }) => {
      const meetingId = payload?.meetingId || socket.data.meetingId;
      if (!meetingId) return;
      const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
      if (!meeting) return;
      if (user.role !== ROLES.SUPER_ADMIN && user.role !== ROLES.TEACHER && meeting.hostId !== user.id) {
        socket.emit(SOCKET_EVENTS.ERROR, { error: 'Only host or teacher can clear shared text' });
        return;
      }

      await prisma.sharedText.updateMany({
        where: { meetingId, clearedAt: null },
        data: { clearedAt: new Date() },
      });
      io.to(meetingId).emit(SOCKET_EVENTS.TEXT_CLEARED, { meetingId });
    });

    socket.on('disconnect', async () => {
      const meetingId = socket.data.meetingId;
      if (!meetingId) return;
      // Only mark offline if user has no other active sockets in this meeting
      const roomSockets = await io.in(meetingId).fetchSockets();
      const stillInRoom = roomSockets.some((s) => s.data.user?.id === user.id && s.id !== socket.id);
      if (!stillInRoom) {
        const now = new Date();
        await prisma.$transaction([
          prisma.meetingParticipant.updateMany({
            where: { meetingId, userId: user.id, leftAt: null },
            data: { leftAt: now },
          }),
          prisma.screenShareSession.updateMany({
            where: { meetingId, userId: user.id, active: true },
            data: { active: false, endedAt: now },
          }),
        ]);
        await Promise.all([emitParticipants(io, meetingId), emitScreenList(io, meetingId)]);
      }
    });
  });

  ioInstance = io;
  return io;
}
