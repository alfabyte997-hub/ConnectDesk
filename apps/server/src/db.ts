import { PrismaClient } from '@prisma/client';
import { AppConfigPublic, PublicUser, RoleName, ScreenQualityPreset } from '@connectdesk/shared';
import { config } from './config.js';

const globalForPrisma = globalThis as unknown as { __cdPrisma?: PrismaClient };

export const prisma =
  globalForPrisma.__cdPrisma ??
  new PrismaClient(
    config.databaseUrl ? { datasources: { db: { url: config.databaseUrl } } } : undefined,
  );

if (!globalForPrisma.__cdPrisma) {
  globalForPrisma.__cdPrisma = prisma;
}

export function toPublicUser(user: {
  id: string;
  userCode: string;
  fullName: string;
  username: string;
  email: string | null;
  phone: string | null;
  status: 'ACTIVE' | 'DISABLED';
  lastLoginAt: Date | null;
  createdAt: Date;
  role: { name: string };
}): PublicUser {
  return {
    id: user.id,
    userCode: user.userCode,
    fullName: user.fullName,
    username: user.username,
    email: user.email,
    phone: user.phone,
    role: user.role.name as RoleName,
    status: user.status,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    createdAt: user.createdAt.toISOString(),
  };
}

export async function getSystemSettings(): Promise<AppConfigPublic> {
  const rows = await prisma.systemSetting.findMany({
    where: {
      key: {
        in: ['app_name', 'public_registration_enabled', 'max_file_size_mb', 'default_screen_quality'],
      },
    },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    appName: map.get('app_name') || process.env.APP_NAME || 'ConnectDesk',
    publicRegistrationEnabled: (map.get('public_registration_enabled') ?? 'true') === 'true',
    maxFileSizeMb: Number(map.get('max_file_size_mb') || process.env.MAX_FILE_SIZE_MB || 50),
    defaultScreenQuality: (map.get('default_screen_quality') || 'balanced') as ScreenQualityPreset,
  };
}

export async function logActivity(params: {
  userId?: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  ipAddress?: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    await prisma.activityLog.create({
      data: {
        userId: params.userId ?? null,
        action: params.action,
        entity: params.entity,
        entityId: params.entityId,
        ipAddress: params.ipAddress,
        metadata: params.metadata as object | undefined,
      },
    });
  } catch (err) {
    console.error('ActivityLog write failed:', err);
  }
}

export async function nextSequenceCode(
  settingKey: 'user_code_seq' | 'meeting_code_seq',
  formatter: (num: number) => string,
): Promise<string> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.systemSetting.findUnique({ where: { key: settingKey } });
    const start = settingKey === 'user_code_seq' ? 100001 : 1;
    const current = existing ? Number.parseInt(existing.value, 10) : start;
    await tx.systemSetting.upsert({
      where: { key: settingKey },
      update: { value: String(current + 1) },
      create: { key: settingKey, value: String(current + 1) },
    });
    return formatter(current);
  });
}
