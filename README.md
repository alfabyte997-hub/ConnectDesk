# ConnectDesk

Lightweight, secure, full-stack collaboration platform for **classrooms, training institutes, offices, and remote teams** — supporting both **Web** and **Windows Desktop (Electron)** using one backend and one independent account system.

## Features
- **Independent Accounts** (no Gmail/Microsoft/social login required): Unique `CD100001`-style User ID, username/password (Argon2id), optional email/phone, open vs admin-only registration, one-time recovery codes, login history & session management.
- **Role-Based Access Control**: `SUPER_ADMIN`, `TEACHER`, `STUDENT` strictly enforced on the backend and SFU token layer.
- **Meetings**: Unique `CD-MTG-YYYY-0001` IDs, optional passwords, invite links, participant moderation, meeting permissions, history & duration tracking.
- **Audio, Video & Multi-PC Screen Sharing**: Powered by **LiveKit SFU** (1 teacher upload stream fans out smoothly to 20+ students), device selector, active speaker indicator, connection quality, configurable quality/FPS presets.
- **Consent-Based Student Screen Sharing**: Teacher clicks **Request Screen** → Student sees prompt and accepts/declines → LiveKit token refreshes dynamically to permit publishing → Student or Host can stop anytime.
- **Full-Screen Remote Screen Viewer**: View-only, Browser Fullscreen API + Electron native fullscreen, Fit to Screen / Original Size toggle.
- **Secure File Sharing**: Extension & MIME whitelist, configurable max size, UUID disk filenames, path-traversal guard, share with all or selected participant, upload/download progress.
- **Live Text Sharing**: Real-time Unicode instructions supporting **Marathi (मराठी), Hindi (हिंदी), English**, live banner, copy, clear, history.
- **Configurable Branding**: Change `APP_NAME` in `.env` or Admin Panel Settings anytime.

## Project Structure
```text
packages/shared/       # Shared types, constants, Zod validation schemas
apps/server/           # Express + Socket.IO + Prisma (12 models) + LiveKit token API
apps/web/              # React 19 + TypeScript + Vite + Tailwind v4
apps/desktop/          # Hardened Electron wrapper loading the shared web build
infrastructure/        # Docker Compose (Postgres, LiveKit, coturn, Caddy HTTPS)
.env.example           # Single environment template
```

## 1. Prerequisites
- **Node.js 20+ LTS** (installed)
- **PostgreSQL 15+** (native or via Docker)
- **LiveKit Server** (single binary or Docker) for real-time audio/video/screen sharing

## 2. Local Development Setup

```powershell
# 1. Copy environment template and set strong secrets
Copy-Item .env.example .env

# 2. Install workspace dependencies
npm install

# 3. Build shared package & generate Prisma client
npm run build:shared
npm run db:generate

# 4. Push schema to PostgreSQL & seed initial Super Admin
npm run db:push
npm run db:seed

# 5. Start backend server (port 3000)
npm run dev:server

# 6. In a second terminal, start web frontend (port 5173)
npm run dev:web
```

Default seeded admin credentials (override in `.env` before running `db:seed`):
- **Username**: `admin` (User ID `CD100000`)
- **Password**: value of `SEED_ADMIN_PASSWORD` (default `ChangeMe@12345`) — change immediately after first login!

## 3. Running LiveKit SFU & PostgreSQL with Docker (Optional)
```powershell
docker compose -f infrastructure/docker-compose.yml up -d postgres livekit
```
If you are on an 8 GB RAM machine without Docker, you can run native PostgreSQL and download the single Windows binary `livekit-server.exe` from LiveKit GitHub releases:
```powershell
.\livekit-server.exe --config infrastructure\livekit.yaml
```

## 4. Classroom LAN Deployment
1. Build production bundles:
   ```powershell
   npm run build
   ```
2. On the host/teacher PC, note its LAN IP (`ipconfig`, e.g., `192.168.1.100`).
3. Update `.env`:
   ```env
   HOST=0.0.0.0
   PORT=3000
   SERVER_PUBLIC_URL=http://192.168.1.100:3000
   APP_URL=http://192.168.1.100:3000
   CORS_ORIGINS=http://192.168.1.100:3000
   LIVEKIT_PUBLIC_URL=ws://192.168.1.100:7880
   COOKIE_SECURE=false
   ```
4. Start the server (`npm --workspace @connectdesk/server run start`) — it serves both the API and the built web UI from port `3000`.
5. Allow inbound TCP `3000`, `7880`, `7881` and UDP `50000-50200` on Windows Firewall (Private/LAN profile only).
6. **Important browser note**: Chrome/Edge restrict microphone, camera, and screen capture on plain `http://192.168.x.x`. Either serve LAN over local HTTPS (e.g. `mkcert`) or use the Electron Desktop App.

## 5. Internet Deployment (VPS + HTTPS + TURN)
1. Point your domain (e.g., `meet.example.com`) to a Linux VPS (4 vCPU, 8 GB RAM recommended for 1–3 classrooms).
2. Edit `infrastructure/livekit.yaml`, `infrastructure/coturn.conf`, and `.env` with strong random secrets and your public domain/IP.
3. Start all services including Caddy (automatic Let's Encrypt HTTPS/WSS) and coturn (TURN relay):
   ```bash
   docker compose -f infrastructure/docker-compose.yml --profile internet up -d
   ```

## 6. Windows Desktop Application (Electron)
```powershell
# Run in desktop mode (after `npm run build:web`)
npm run dev:desktop

# Build Windows NSIS installer (.exe output in /release)
npm --workspace @connectdesk/desktop run package:win
```
On the login screen, click the **Server** icon to enter your LAN (`http://192.168.1.100:3000`) or Internet (`https://meet.example.com`) address.

## 7. Testing
```powershell
# Run unit & security tests
npm test

# Typecheck all workspaces
npm run typecheck
```
Before declaring classroom production readiness, physically verify:
1. Screen sharing and full-screen viewing across **at least 2 PCs**.
2. Audio, video, screen sharing, files, and live text with **1 teacher + 20 students** on your target network.

## Security & Privacy Notes
- Remote screen viewing is strictly **view-only** (no remote keyboard/mouse control).
- No covert monitoring: students explicitly accept/decline screen requests and can stop sharing anytime.
- Browser Fullscreen API may still allow local OS taskbars depending on OS settings; the remote taskbar is visible when capturing a full display.
- All file downloads require authentication and send `X-Content-Type-Options: nosniff` + `Content-Disposition: attachment`.
