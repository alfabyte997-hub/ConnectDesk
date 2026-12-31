import { app, BrowserWindow, desktopCapturer, ipcMain, Notification, safeStorage, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

interface StoredConfig {
  serverUrl: string;
  encryptedRefreshToken?: string;
}

const DEFAULT_SERVER_URL = process.env.CONNECTDESK_SERVER_URL || 'http://localhost:4000';
const configFile = () => path.join(app.getPath('userData'), 'config.json');

function readConfig(): StoredConfig {
  try {
    const raw = fs.readFileSync(configFile(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredConfig>;
    return {
      serverUrl: typeof parsed.serverUrl === 'string' && parsed.serverUrl ? parsed.serverUrl : DEFAULT_SERVER_URL,
      encryptedRefreshToken: parsed.encryptedRefreshToken,
    };
  } catch {
    return { serverUrl: DEFAULT_SERVER_URL };
  }
}

function writeConfig(cfg: StoredConfig): void {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true });
  fs.writeFileSync(configFile(), JSON.stringify(cfg, null, 2), 'utf8');
}

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

let mainWindow: BrowserWindow | null = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'ConnectDesk',
    autoHideMenuBar: true,
    backgroundColor: '#0a1628',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  // Allow only essential media & fullscreen permissions requested by the user
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = new Set(['media', 'display-capture', 'fullscreen', 'notifications', 'clipboard-sanitized-write']);
    callback(allowed.has(permission));
  });

  // Prevent arbitrary external navigation inside the app window
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl && isValidHttpUrl(devUrl)) {
    mainWindow.loadURL(devUrl);
  } else {
    const packagedWeb = path.join(__dirname, '../web-dist/index.html');
    const workspaceWeb = path.resolve(__dirname, '../../web/dist/index.html');
    const indexPath = fs.existsSync(packagedWeb) ? packagedWeb : workspaceWeb;
    mainWindow.loadFile(indexPath);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ==================== VALIDATED SECURE IPC HANDLERS ====================

ipcMain.handle('cd:get-server-url', () => readConfig().serverUrl);

ipcMain.handle('cd:set-server-url', (_evt, url: unknown) => {
  if (typeof url !== 'string' || !isValidHttpUrl(url.trim())) {
    throw new Error('Server URL must start with http:// or https://');
  }
  const current = readConfig();
  writeConfig({ ...current, serverUrl: url.trim().replace(/\/+$/, '') });
});

ipcMain.handle('cd:get-screen-sources', async () => {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 480, height: 270 },
  });
  return sources.map((s) => ({
    id: s.id,
    name: s.name,
    thumbnailDataUrl: s.thumbnail.toDataURL(),
  }));
});

ipcMain.handle('cd:set-fullscreen', (_evt, enabled: unknown) => {
  if (typeof enabled !== 'boolean' || !mainWindow) return false;
  mainWindow.setFullScreen(enabled);
  return mainWindow.isFullScreen();
});

ipcMain.handle('cd:notify', (_evt, title: unknown, body: unknown) => {
  if (typeof title !== 'string' || typeof body !== 'string') return;
  if (Notification.isSupported()) {
    new Notification({ title: title.slice(0, 80), body: body.slice(0, 220) }).show();
  }
});

ipcMain.handle('cd:get-refresh-token', () => {
  const cfg = readConfig();
  if (!cfg.encryptedRefreshToken || !safeStorage.isEncryptionAvailable()) return null;
  try {
    return safeStorage.decryptString(Buffer.from(cfg.encryptedRefreshToken, 'base64'));
  } catch {
    return null;
  }
});

ipcMain.handle('cd:set-refresh-token', (_evt, token: unknown) => {
  const cfg = readConfig();
  if (token === null) {
    delete cfg.encryptedRefreshToken;
    writeConfig(cfg);
    return;
  }
  if (typeof token !== 'string' || !token) return;
  if (safeStorage.isEncryptionAvailable()) {
    cfg.encryptedRefreshToken = safeStorage.encryptString(token).toString('base64');
    writeConfig(cfg);
  }
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
