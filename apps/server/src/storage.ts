import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ALLOWED_FILE_EXTENSIONS, ALLOWED_MIME_TYPES } from '@connectdesk/shared';
import { config } from './config.js';

// Storage adapter: local disk today, swappable to S3/R2 later without changing routes.
const allowedExtSet = new Set<string>(ALLOWED_FILE_EXTENSIONS);

export function ensureUploadDir(): void {
  fs.mkdirSync(config.uploadDir, { recursive: true });
}

export function validateFileMeta(originalName: string, mimeType: string): {
  safeOriginalName: string;
  extension: string;
} {
  const baseName = path.basename(originalName).replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_').trim();
  const safeOriginalName = baseName.slice(0, 180) || 'file';
  const ext = path.extname(safeOriginalName).slice(1).toLowerCase();

  if (!ext || !allowedExtSet.has(ext)) {
    throw Object.assign(new Error(`File type .${ext || 'unknown'} is not permitted`), { status: 400 });
  }
  if (!ALLOWED_MIME_TYPES.has(mimeType.toLowerCase())) {
    throw Object.assign(new Error(`MIME type ${mimeType} is not permitted`), { status: 400 });
  }

  return { safeOriginalName, extension: ext };
}

export function generateStorageKey(extension: string): string {
  const datePrefix = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `${datePrefix}-${crypto.randomUUID()}.${extension}`;
}

export function resolveSafePath(storageKey: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(storageKey)) {
    throw Object.assign(new Error('Invalid storage key'), { status: 400 });
  }
  const resolved = path.resolve(config.uploadDir, storageKey);
  const root = path.resolve(config.uploadDir);
  if (!resolved.startsWith(root + path.sep)) {
    throw Object.assign(new Error('Path traversal blocked'), { status: 400 });
  }
  return resolved;
}

export async function deleteStoredFile(storageKey: string): Promise<void> {
  try {
    const filePath = resolveSafePath(storageKey);
    await fs.promises.unlink(filePath);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.error('Failed to delete stored file:', err);
    }
  }
}
