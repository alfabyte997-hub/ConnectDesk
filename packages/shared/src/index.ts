export * from './schemas.js';

export const ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  TEACHER: 'TEACHER',
  STUDENT: 'STUDENT',
} as const;

export type RoleName = (typeof ROLES)[keyof typeof ROLES];

export const ACCOUNT_STATUS = {
  ACTIVE: 'ACTIVE',
  DISABLED: 'DISABLED',
} as const;

export type AccountStatus = (typeof ACCOUNT_STATUS)[keyof typeof ACCOUNT_STATUS];

export const MEETING_STATUS = {
  SCHEDULED: 'SCHEDULED',
  ACTIVE: 'ACTIVE',
  ENDED: 'ENDED',
} as const;

export type MeetingStatus = (typeof MEETING_STATUS)[keyof typeof MEETING_STATUS];

export const SCREEN_PERMISSION_STATUS = {
  PENDING: 'PENDING',
  ACCEPTED: 'ACCEPTED',
  DECLINED: 'DECLINED',
  REVOKED: 'REVOKED',
  EXPIRED: 'EXPIRED',
} as const;

export type ScreenPermissionStatus =
  (typeof SCREEN_PERMISSION_STATUS)[keyof typeof SCREEN_PERMISSION_STATUS];

export const ALLOWED_FILE_EXTENSIONS = [
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'txt', 'jpg', 'jpeg', 'png', 'mp4', 'zip',
] as const;

export const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'image/jpeg',
  'image/png',
  'video/mp4',
  'application/zip',
  'application/x-zip-compressed',
  'application/octet-stream', // checked alongside strict extension whitelist
]);

export const SCREEN_QUALITY_PRESETS = {
  low: { label: 'Classroom Saver (720p, 10 fps)', width: 1280, height: 720, frameRate: 10, maxBitrate: 1_000_000 },
  balanced: { label: 'Balanced (720p, 15 fps)', width: 1280, height: 720, frameRate: 15, maxBitrate: 1_800_000 },
  high: { label: 'Crisp Text (1080p, 15 fps)', width: 1920, height: 1080, frameRate: 15, maxBitrate: 2_800_000 },
  motion: { label: 'Smooth Video (1080p, 30 fps)', width: 1920, height: 1080, frameRate: 30, maxBitrate: 4_000_000 },
} as const;

export type ScreenQualityPreset = keyof typeof SCREEN_QUALITY_PRESETS;

export const SOCKET_EVENTS = {
  // Meeting presence
  JOIN_ROOM: 'meeting:join',
  LEAVE_ROOM: 'meeting:leave',
  PARTICIPANTS_UPDATED: 'meeting:participants',
  MEETING_ENDED: 'meeting:ended',
  PARTICIPANT_REMOVED: 'meeting:removed',
  MUTE_PARTICIPANT: 'meeting:mute',
  MUTED_BY_HOST: 'meeting:muted',
  PERMISSIONS_UPDATED: 'meeting:permissions',

  // Screen sharing consent workflow
  SCREEN_REQUEST: 'screen:request',
  SCREEN_REQUEST_RECEIVED: 'screen:request_received',
  SCREEN_RESPOND: 'screen:respond',
  SCREEN_PERMISSION_UPDATED: 'screen:permission_updated',
  SCREEN_STARTED: 'screen:started',
  SCREEN_STOPPED: 'screen:stopped',
  SCREEN_REVOKE: 'screen:revoke',
  SCREEN_LIST_UPDATED: 'screen:list_updated',

  // Live text sharing
  TEXT_PUBLISH: 'text:publish',
  TEXT_RECEIVED: 'text:received',
  TEXT_CLEAR: 'text:clear',
  TEXT_CLEARED: 'text:cleared',

  // File sharing notifications
  FILE_SHARED: 'file:shared',

  // Errors
  ERROR: 'app:error',
} as const;

export interface PublicUser {
  id: string;
  userCode: string;
  fullName: string;
  username: string;
  email: string | null;
  phone: string | null;
  role: RoleName;
  status: AccountStatus;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface MeetingPermissions {
  allowStudentMic: boolean;
  allowStudentCamera: boolean;
  allowStudentScreenShare: boolean;
  allowStudentFileShare: boolean;
  allowStudentLiveText: boolean;
}

export const DEFAULT_MEETING_PERMISSIONS: MeetingPermissions = {
  allowStudentMic: true,
  allowStudentCamera: true,
  allowStudentScreenShare: false,
  allowStudentLiveText: false,
  allowStudentFileShare: false,
};

export interface AppConfigPublic {
  appName: string;
  publicRegistrationEnabled: boolean;
  maxFileSizeMb: number;
  defaultScreenQuality: ScreenQualityPreset;
}

export interface ScreenShareEntry {
  sessionId: string;
  meetingId: string;
  userId: string;
  userCode: string;
  fullName: string;
  role: RoleName;
  sourceLabel: string;
  quality: ScreenQualityPreset;
  startedAt: string;
}

export interface SharedTextEntry {
  id: string;
  meetingId: string;
  authorId: string;
  authorName: string;
  authorCode: string;
  content: string;
  isLiveBanner: boolean;
  createdAt: string;
}

export interface SharedFileEntry {
  id: string;
  meetingId: string;
  uploaderId: string;
  uploaderName: string;
  originalName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  recipientId: string | null;
  recipientName: string | null;
  createdAt: string;
}

export interface MeetingSummary {
  id: string;
  meetingCode: string;
  title: string;
  description: string | null;
  isPublic: boolean;
  hasPassword: boolean;
  status: MeetingStatus;
  maxParticipants: number;
  host: { id: string; userCode: string; fullName: string; role: RoleName };
  participantCount: number;
  permissions: MeetingPermissions;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(startIso: string | null, endIso?: string | null): string {
  if (!startIso) return '—';
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  const sec = Math.max(0, Math.floor((end - start) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}
