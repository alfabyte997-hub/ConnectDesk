import { describe, it, expect } from 'vitest';
import request from 'supertest';
import {
  registerSchema,
  loginSchema,
  createMeetingSchema,
  publishTextSchema,
  formatBytes,
  formatDuration,
} from '@connectdesk/shared';
import { validateFileMeta, resolveSafePath, generateStorageKey } from '../storage.js';
import { signAccessToken, verifyAccessToken } from '../middleware.js';
import { createApp } from '../index.js';

describe('Shared validation schemas', () => {
  it('accepts valid independent registration without email/phone', () => {
    const parsed = registerSchema.safeParse({
      fullName: 'Abhijeet Talekar',
      username: 'Abhijeet_01',
      password: 'StrongPassword@123',
      confirmPassword: 'StrongPassword@123',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.username).toBe('abhijeet_01');
    }
  });

  it('rejects mismatched passwords and weak passwords', () => {
    const parsed = registerSchema.safeParse({
      fullName: 'Test User',
      username: 'testuser',
      password: '123',
      confirmPassword: '456',
    });
    expect(parsed.success).toBe(false);
  });

  it('supports login by User ID or username', () => {
    expect(loginSchema.safeParse({ identifier: 'CD100001', password: 'secret' }).success).toBe(true);
    expect(loginSchema.safeParse({ identifier: 'student1', password: 'secret' }).success).toBe(true);
  });

  it('validates Marathi/Hindi Unicode live text', () => {
    const res = publishTextSchema.safeParse({
      meetingId: 'mtg1',
      content: 'मायक्रोसॉफ्ट एक्सेल उघडा आणि नवीन वर्कबुक तयार करा. Open Excel. नई वर्कबुक खोलें।',
      isLiveBanner: true,
    });
    expect(res.success).toBe(true);
  });

  it('validates meeting creation bounds', () => {
    expect(createMeetingSchema.safeParse({ title: 'Excel Batch A', maxParticipants: 25 }).success).toBe(true);
    expect(createMeetingSchema.safeParse({ title: 'X', maxParticipants: 500 }).success).toBe(false);
  });
});

describe('Security & storage guards', () => {
  it('allows whitelisted file types and sanitizes path segments', () => {
    const meta = validateFileMeta('../../etc/Lesson_1.pdf', 'application/pdf');
    expect(meta.extension).toBe('pdf');
    expect(meta.safeOriginalName).toBe('Lesson_1.pdf');
  });

  it('blocks executable and disallowed file types', () => {
    expect(() => validateFileMeta('malware.exe', 'application/x-msdownload')).toThrow();
    expect(() => validateFileMeta('shell.sh', 'text/x-shellscript')).toThrow();
  });

  it('blocks path traversal in storage keys', () => {
    expect(() => resolveSafePath('../.env')).toThrow();
    expect(() => resolveSafePath('a/b/c.pdf')).toThrow();
    const key = generateStorageKey('pdf');
    expect(resolveSafePath(key)).toContain(key);
  });

  it('signs and verifies JWT access tokens', () => {
    const token = signAccessToken({
      sub: 'user-1',
      userCode: 'CD100001',
      role: 'TEACHER',
      sid: 'sess-1',
    });
    const decoded = verifyAccessToken(token);
    expect(decoded.sub).toBe('user-1');
    expect(decoded.role).toBe('TEACHER');
    expect(decoded.userCode).toBe('CD100001');
  });
});

describe('HTTP API guards', () => {
  const app = createApp();

  it('rejects unauthenticated requests to protected endpoints', async () => {
    const res1 = await request(app).get('/api/auth/me');
    expect(res1.status).toBe(401);
    const res2 = await request(app).get('/api/meetings');
    expect(res2.status).toBe(401);
    const res3 = await request(app).get('/api/users/admin/list');
    expect(res3.status).toBe(401);
  });

  it('formats sizes and durations cleanly', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatDuration(null)).toBe('—');
  });
});
