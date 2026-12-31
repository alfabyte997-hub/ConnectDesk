import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { prisma, getSystemSettings } from './db.js';
import { apiRateLimiter, errorHandler } from './middleware.js';
import { ensureUploadDir } from './storage.js';
import { initSocketServer } from './socket.js';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { meetingsRouter } from './routes/meetings.js';
import { filesRouter } from './routes/files.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false, // managed by Caddy/frontend so WebRTC WSS/media work smoothly
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.use(
    cors({
      origin(origin, cb) {
        if (!origin) return cb(null, true);
        if (config.corsOrigins.includes(origin) || origin.startsWith('http://localhost:') || origin.startsWith('file://')) {
          return cb(null, true);
        }
        return cb(null, !config.isProd);
      },
      credentials: true,
    }),
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', apiRateLimiter);

  // Health check
  app.get('/api/health', async (_req, res) => {
    if (!config.databaseUrl) {
      res.status(503).json({
        status: 'degraded',
        appName: config.appName,
        database: 'not_configured',
        error: 'DATABASE_URL (or POSTGRES_PRISMA_URL) is not configured on the server.',
        timestamp: new Date().toISOString(),
      });
      return;
    }
    let dbOk = false;
    let dbErr: string | undefined;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch (err) {
      dbOk = false;
      dbErr = config.isProd ? 'unreachable' : (err as Error).message;
    }
    const settings = dbOk ? await getSystemSettings().catch(() => null) : null;
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? 'ok' : 'degraded',
      appName: settings?.appName || config.appName,
      database: dbOk ? 'connected' : dbErr || 'unreachable',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/meetings', meetingsRouter);
  app.use('/api/files', filesRouter);

  // Serve built web app in local / single-server LAN mode (Vercel CDN serves static files directly)
  if (!config.isVercel) {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const webDist = path.resolve(__dirname, '../../web/dist');
    if (fs.existsSync(webDist)) {
      app.use(express.static(webDist));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
        res.sendFile(path.join(webDist, 'index.html'));
      });
    }
  }

  app.use(errorHandler);
  return app;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain) {
  ensureUploadDir();
  const app = createApp();
  const server = http.createServer(app);
  initSocketServer(server);

  server.listen(config.port, config.host, () => {
    console.log(`${config.appName} server listening on http://${config.host}:${config.port}`);
    console.log(`LiveKit SFU target: ${config.livekitPublicUrl}`);
  });

  const shutdown = async () => {
    console.log('Shutting down gracefully...');
    server.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
