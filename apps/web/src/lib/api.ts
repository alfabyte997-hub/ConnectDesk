export interface DesktopBridge {
  isDesktop: boolean;
  getServerUrl: () => Promise<string>;
  setServerUrl: (url: string) => Promise<void>;
  getScreenSources: () => Promise<Array<{ id: string; name: string; thumbnailDataUrl: string }>>;
  setFullscreen: (enabled: boolean) => Promise<boolean>;
  notify: (title: string, body: string) => Promise<void>;
  getRefreshToken: () => Promise<string | null>;
  setRefreshToken: (token: string | null) => Promise<void>;
}

declare global {
  interface Window {
    connectDesk?: DesktopBridge;
  }
}

export const isDesktop = Boolean(window.connectDesk?.isDesktop);

let apiBaseUrl = '';
let accessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export async function initApiBase(): Promise<string> {
  if (window.connectDesk) {
    const saved = await window.connectDesk.getServerUrl();
    apiBaseUrl = saved.replace(/\/+$/, '');
  } else {
    apiBaseUrl = '';
  }
  return apiBaseUrl;
}

export function getApiBase(): string {
  return apiBaseUrl;
}

export function getSocketOrigin(): string {
  if (apiBaseUrl) return apiBaseUrl;
  return window.location.origin;
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function tryRefresh(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const desktopRefresh = window.connectDesk ? await window.connectDesk.getRefreshToken() : null;
      const res = await fetch(`${apiBaseUrl}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(desktopRefresh ? { refreshToken: desktopRefresh } : {}),
      });
      if (!res.ok) {
        accessToken = null;
        if (window.connectDesk) await window.connectDesk.setRefreshToken(null);
        return null;
      }
      const data = (await res.json()) as { accessToken: string; refreshToken?: string };
      accessToken = data.accessToken;
      if (window.connectDesk && data.refreshToken) {
        await window.connectDesk.setRefreshToken(data.refreshToken);
      }
      return data.accessToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function api<T = unknown>(
  path: string,
  options: RequestInit & { skipAuth?: boolean; retried?: boolean } = {},
): Promise<T> {
  const { skipAuth, retried, headers, ...rest } = options;
  const finalHeaders = new Headers(headers);
  if (!skipAuth && accessToken) {
    finalHeaders.set('Authorization', `Bearer ${accessToken}`);
  }
  if (rest.body && !(rest.body instanceof FormData) && !finalHeaders.has('Content-Type')) {
    finalHeaders.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${apiBaseUrl}${path}`, {
    ...rest,
    credentials: 'include',
    headers: finalHeaders,
  });

  if (res.status === 401 && !skipAuth && !retried) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      return api<T>(path, { ...options, retried: true });
    }
  }

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : {};
  if (!res.ok) {
    throw new ApiError(
      (data as { error?: string }).error || `Request failed (${res.status})`,
      res.status,
      data as Record<string, unknown>,
    );
  }
  return data as T;
}

export async function downloadAuthorizedFile(
  fileId: string,
  filename: string,
  onProgress?: (pct: number) => void,
): Promise<void> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  const res = await fetch(`${apiBaseUrl}/api/files/download/${fileId}`, {
    headers,
    credentials: 'include',
  });
  if (!res.ok) {
    throw new Error('Failed to download file');
  }

  const total = Number(res.headers.get('content-length') || 0);
  const reader = res.body?.getReader();
  if (!reader) {
    const blob = await res.blob();
    triggerBlobSave(blob, filename);
    onProgress?.(100);
    return;
  }

  const chunks: BlobPart[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.length;
      if (total > 0) onProgress?.(Math.min(100, Math.round((received / total) * 100)));
    }
  }
  onProgress?.(100);
  triggerBlobSave(new Blob(chunks), filename);
}

function triggerBlobSave(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
