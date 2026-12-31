import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load single root .env file (avoid duplicating .env files per workspace)
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config();

const isProd = process.env.NODE_ENV === 'production';

function required(name: string, devFallback: string): string {
  const val = process.env[name]?.trim();
  if (val) return val;
  if (isProd) {
    throw new Error(`Missing required environment variable in production: ${name}`);
  }
  return devFallback;
}

export const config = {
  isProd,
  appName: process.env.APP_NAME || 'ConnectDesk',
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT || 4000),
  appUrl: process.env.APP_URL || 'http://localhost:5173',
  serverPublicUrl: process.env.SERVER_PUBLIC_URL || 'http://localhost:4000',
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:4000')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  databaseUrl: required(
    'DATABASE_URL',
    'postgresql://connectdesk:change-me-db-password@localhost:5432/connectdesk?schema=public',
  ),
  jwtAccessSecret: required(
    'JWT_ACCESS_SECRET',
    'dev-only-access-secret-change-in-production-32chars',
  ),
  jwtRefreshSecret: required(
    'JWT_REFRESH_SECRET',
    'dev-only-refresh-secret-change-in-production-32chars',
  ),
  accessTokenTtl: process.env.ACCESS_TOKEN_TTL || '15m',
  refreshTokenTtlDays: Number(process.env.REFRESH_TOKEN_TTL_DAYS || 14),
  cookieSecure: process.env.COOKIE_SECURE === 'true' || isProd,
  storageDriver: process.env.STORAGE_DRIVER || 'local',
  uploadDir: path.resolve(__dirname, '../../../', process.env.UPLOAD_DIR || 'uploads'),
  defaultMaxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB || 50),
  livekitUrl: process.env.LIVEKIT_URL || 'ws://localhost:7880',
  livekitPublicUrl: process.env.LIVEKIT_PUBLIC_URL || process.env.LIVEKIT_URL || 'ws://localhost:7880',
  livekitApiKey: required('LIVEKIT_API_KEY', 'devkey'),
  livekitApiSecret: required('LIVEKIT_API_SECRET', 'secret-change-me-at-least-32-characters-long'),
  turnUrl: process.env.TURN_URL || '',
  turnUsername: process.env.TURN_USERNAME || '',
  turnPassword: process.env.TURN_PASSWORD || '',
} as const;
