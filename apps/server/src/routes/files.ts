import { Router } from 'express';
import fs from 'node:fs';
import multer from 'multer';
import { ROLES, SOCKET_EVENTS, type MeetingPermissions, type SharedFileEntry } from '@connectdesk/shared';
import { prisma, getSystemSettings, logActivity } from '../db.js';
import { asyncHandler, getClientIp, requireAuth } from '../middleware.js';
import {
  deleteStoredFile,
  ensureUploadDir,
  generateStorageKey,
  resolveSafePath,
  validateFileMeta,
} from '../storage.js';
import { getIO } from '../socket.js';

export const filesRouter = Router();

filesRouter.use(requireAuth);

try {
  ensureUploadDir();
} catch (err) {
  console.warn('Upload directory initialization skipped:', err);
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      ensureUploadDir();
      cb(null, resolveSafePath('placeholder.txt').replace(/placeholder\.txt$/, ''));
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => {
    try {
      const { extension } = validateFileMeta(file.originalname, file.mimetype);
      cb(null, generateStorageKey(extension));
    } catch (err) {
      cb(err as Error, '');
    }
  },
});

function toFileEntry(f: {
  id: string;
  meetingId: string;
  uploaderId: string;
  originalName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  recipientId: string | null;
  createdAt: Date;
  uploader: { fullName: string };
  recipient: { fullName: string } | null;
}): SharedFileEntry {
  return {
    id: f.id,
    meetingId: f.meetingId,
    uploaderId: f.uploaderId,
    uploaderName: f.uploader.fullName,
    originalName: f.originalName,
    mimeType: f.mimeType,
    extension: f.extension,
    sizeBytes: f.sizeBytes,
    recipientId: f.recipientId,
    recipientName: f.recipient?.fullName ?? null,
    createdAt: f.createdAt.toISOString(),
  };
}

// List authorized files in a meeting
filesRouter.get(
  '/:meetingId',
  asyncHandler(async (req, res) => {
    const meetingId = String(req.params.meetingId);
    const userId = req.auth!.sub;
    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found' });
      return;
    }

    const isHostOrAdmin = req.auth!.role === ROLES.SUPER_ADMIN || meeting.hostId === userId;
    if (!isHostOrAdmin) {
      const p = await prisma.meetingParticipant.findUnique({
        where: { meetingId_userId: { meetingId, userId } },
      });
      if (!p || p.removed) {
        res.status(403).json({ error: 'Join this meeting to view shared files' });
        return;
      }
    }

    const files = await prisma.sharedFile.findMany({
      where: isHostOrAdmin
        ? { meetingId }
        : {
            meetingId,
            OR: [{ recipientId: null }, { recipientId: userId }, { uploaderId: userId }],
          },
      include: {
        uploader: { select: { fullName: true } },
        recipient: { select: { fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    res.json({ files: files.map(toFileEntry) });
  }),
);

// Upload file (validates meeting membership, permission, size, MIME, extension)
filesRouter.post(
  '/:meetingId/upload',
  asyncHandler(async (req, res, next) => {
    const meetingId = String(req.params.meetingId);
    const userId = req.auth!.sub;
    const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
    if (!meeting || meeting.status === 'ENDED') {
      res.status(404).json({ error: 'Active meeting not found' });
      return;
    }

    const isHostOrAdmin = req.auth!.role === ROLES.SUPER_ADMIN || meeting.hostId === userId;
    const perms = (meeting.permissionsJson || {}) as Partial<MeetingPermissions>;
    if (!isHostOrAdmin) {
      const p = await prisma.meetingParticipant.findUnique({
        where: { meetingId_userId: { meetingId, userId } },
      });
      if (!p || p.removed) {
        res.status(403).json({ error: 'Join this meeting before sharing files' });
        return;
      }
      if (!perms.allowStudentFileShare && req.auth!.role !== ROLES.TEACHER) {
        res.status(403).json({ error: 'File sharing is disabled for participants in this meeting' });
        return;
      }
    }

    const settings = await getSystemSettings();
    const maxBytes = settings.maxFileSizeMb * 1024 * 1024;
    const uploader = multer({ storage, limits: { fileSize: maxBytes } }).single('file');

    uploader(req, res, async (err) => {
      if (err) {
        next(err);
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No file provided' });
        return;
      }

      try {
        const { safeOriginalName, extension } = validateFileMeta(file.originalname, file.mimetype);
        const recipientId =
          typeof req.body?.recipientId === 'string' && req.body.recipientId.trim()
            ? req.body.recipientId.trim()
            : null;

        if (recipientId) {
          const target = await prisma.meetingParticipant.findUnique({
            where: { meetingId_userId: { meetingId, userId: recipientId } },
          });
          if (!target) {
            await deleteStoredFile(file.filename);
            res.status(400).json({ error: 'Selected recipient is not in this meeting' });
            return;
          }
        }

        const record = await prisma.sharedFile.create({
          data: {
            meetingId,
            uploaderId: userId,
            recipientId,
            originalName: safeOriginalName,
            storageKey: file.filename,
            mimeType: file.mimetype,
            extension,
            sizeBytes: file.size,
          },
          include: {
            uploader: { select: { fullName: true } },
            recipient: { select: { fullName: true } },
          },
        });

        const entry = toFileEntry(record);
        const io = getIO();
        if (recipientId) {
          io?.to(`user:${recipientId}`).emit(SOCKET_EVENTS.FILE_SHARED, entry);
          io?.to(`user:${userId}`).emit(SOCKET_EVENTS.FILE_SHARED, entry);
          if (meeting.hostId !== userId && meeting.hostId !== recipientId) {
            io?.to(`user:${meeting.hostId}`).emit(SOCKET_EVENTS.FILE_SHARED, entry);
          }
        } else {
          io?.to(meetingId).emit(SOCKET_EVENTS.FILE_SHARED, entry);
        }

        await logActivity({
          userId,
          action: 'FILE_UPLOADED',
          entity: 'SharedFile',
          entityId: record.id,
          ipAddress: getClientIp(req),
          metadata: { meetingId, originalName: safeOriginalName, sizeBytes: file.size },
        });

        res.status(201).json({ file: entry });
      } catch (innerErr) {
        await deleteStoredFile(file.filename);
        next(innerErr);
      }
    });
  }),
);

// Authorized download (streams as attachment, nosniff, never executed)
filesRouter.get(
  '/download/:fileId',
  asyncHandler(async (req, res) => {
    const fileId = String(req.params.fileId);
    const userId = req.auth!.sub;

    const record = await prisma.sharedFile.findUnique({
      where: { id: fileId },
      include: { meeting: true },
    });
    if (!record) {
      res.status(404).json({ error: 'File not found' });
      return;
    }

    const isHostOrAdmin =
      req.auth!.role === ROLES.SUPER_ADMIN || record.meeting.hostId === userId;
    const isTargetedOrPublic =
      !record.recipientId || record.recipientId === userId || record.uploaderId === userId;

    if (!isHostOrAdmin) {
      const p = await prisma.meetingParticipant.findUnique({
        where: { meetingId_userId: { meetingId: record.meetingId, userId } },
      });
      if (!p || p.removed || !isTargetedOrPublic) {
        res.status(403).json({ error: 'Not authorized to download this file' });
        return;
      }
    }

    const fullPath = resolveSafePath(record.storageKey);
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Stored file missing on server' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', record.mimeType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(record.originalName)}`,
    );
    fs.createReadStream(fullPath).pipe(res);
  }),
);

// Delete file (uploader, host, or Super Admin)
filesRouter.delete(
  '/:fileId',
  asyncHandler(async (req, res) => {
    const fileId = String(req.params.fileId);
    const userId = req.auth!.sub;
    const record = await prisma.sharedFile.findUnique({
      where: { id: fileId },
      include: { meeting: true },
    });
    if (!record) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    const allowed =
      req.auth!.role === ROLES.SUPER_ADMIN ||
      record.meeting.hostId === userId ||
      record.uploaderId === userId;
    if (!allowed) {
      res.status(403).json({ error: 'Insufficient permissions to delete this file' });
      return;
    }

    await prisma.sharedFile.delete({ where: { id: fileId } });
    await deleteStoredFile(record.storageKey);
    res.json({ ok: true });
  }),
);
