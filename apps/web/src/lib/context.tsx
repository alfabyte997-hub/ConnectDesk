import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { AppConfigPublic, PublicUser } from '@connectdesk/shared';
import { api, getAccessToken, getSocketOrigin, initApiBase, setAccessToken } from './api.ts';

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface ToastCtx {
  push: (message: string, tone?: ToastItem['tone']) => void;
}

const ToastContext = createContext<ToastCtx>({ push: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const push = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[9999] flex flex-col gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto max-w-sm rounded-lg border px-4 py-3 text-sm font-medium shadow-lg transition ${
              t.tone === 'error'
                ? 'border-red-200 bg-red-600 text-white'
                : t.tone === 'success'
                  ? 'border-emerald-200 bg-emerald-600 text-white'
                  : 'border-slate-700 bg-navy-950 text-white'
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

interface AuthCtx {
  user: PublicUser | null;
  appConfig: AppConfigPublic;
  socket: Socket | null;
  loading: boolean;
  serverReady: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  register: (payload: {
    fullName: string;
    username: string;
    password: string;
    confirmPassword: string;
    email?: string;
    phone?: string;
  }) => Promise<{ recoveryCode: string; userCode: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  setAppConfig: (cfg: AppConfigPublic) => void;
  activeMeetingId: string | null;
  setActiveMeetingId: (id: string | null) => void;
}

const DEFAULT_CONFIG: AppConfigPublic = {
  appName: 'ConnectDesk',
  publicRegistrationEnabled: true,
  maxFileSizeMb: 50,
  defaultScreenQuality: 'balanced',
};

const AuthContext = createContext<AuthCtx>(null as unknown as AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [appConfig, setAppConfig] = useState<AppConfigPublic>(DEFAULT_CONFIG);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [loading, setLoading] = useState(true);
  const [serverReady, setServerReady] = useState(true);
  const [activeMeetingId, setActiveMeetingId] = useState<string | null>(null);

  const connectSocket = useCallback((token: string) => {
    const s = io(getSocketOrigin(), {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 10,
      reconnectionDelay: 1500,
    });
    setSocket(s);
    return s;
  }, []);

  const refreshUser = useCallback(async () => {
    const data = await api<{ user: PublicUser; config: AppConfigPublic }>('/api/auth/me');
    setUser(data.user);
    setAppConfig(data.config);
    document.title = `${data.config.appName} — Collaboration Platform`;
  }, []);

  useEffect(() => {
    let activeSocket: Socket | null = null;
    (async () => {
      try {
        await initApiBase();
        try {
          const cfg = await api<AppConfigPublic>('/api/auth/config', { skipAuth: true });
          setAppConfig(cfg);
          document.title = `${cfg.appName} — Collaboration Platform`;
          setServerReady(true);
        } catch {
          setServerReady(false);
        }

        const desktopRefresh = window.connectDesk ? await window.connectDesk.getRefreshToken() : null;
        const refRes = await api<{ accessToken: string; refreshToken?: string; user: PublicUser }>(
          '/api/auth/refresh',
          {
            method: 'POST',
            skipAuth: true,
            body: JSON.stringify(desktopRefresh ? { refreshToken: desktopRefresh } : {}),
          },
        );
        setAccessToken(refRes.accessToken);
        if (window.connectDesk && refRes.refreshToken) {
          await window.connectDesk.setRefreshToken(refRes.refreshToken);
        }
        setUser(refRes.user);
        activeSocket = connectSocket(refRes.accessToken);
      } catch {
        setUser(null);
        setAccessToken(null);
      } finally {
        setLoading(false);
      }
    })();

    return () => {
      activeSocket?.disconnect();
    };
  }, [connectSocket]);

  const login = async (identifier: string, password: string) => {
    const res = await api<{ accessToken: string; refreshToken?: string; user: PublicUser }>(
      '/api/auth/login',
      {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ identifier, password }),
      },
    );
    setAccessToken(res.accessToken);
    if (window.connectDesk && res.refreshToken) {
      await window.connectDesk.setRefreshToken(res.refreshToken);
    }
    setUser(res.user);
    socket?.disconnect();
    connectSocket(res.accessToken);
  };

  const register = async (payload: {
    fullName: string;
    username: string;
    password: string;
    confirmPassword: string;
    email?: string;
    phone?: string;
  }) => {
    const res = await api<{
      accessToken: string;
      refreshToken?: string;
      user: PublicUser;
      recoveryCode: string;
    }>('/api/auth/register', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
    setAccessToken(res.accessToken);
    if (window.connectDesk && res.refreshToken) {
      await window.connectDesk.setRefreshToken(res.refreshToken);
    }
    setUser(res.user);
    socket?.disconnect();
    connectSocket(res.accessToken);
    return { recoveryCode: res.recoveryCode, userCode: res.user.userCode };
  };

  const logout = async () => {
    const desktopRefresh = window.connectDesk ? await window.connectDesk.getRefreshToken() : null;
    try {
      await api('/api/auth/logout', {
        method: 'POST',
        body: JSON.stringify(desktopRefresh ? { refreshToken: desktopRefresh } : {}),
      });
    } catch {
      // ignore network error during sign-out
    }
    if (window.connectDesk) await window.connectDesk.setRefreshToken(null);
    socket?.disconnect();
    setSocket(null);
    setAccessToken(null);
    setUser(null);
    setActiveMeetingId(null);
  };

  // Keep socket auth synced if token refreshes
  useEffect(() => {
    if (!socket) return;
    const onConnectErr = () => {
      const latest = getAccessToken();
      if (latest) socket.auth = { token: latest };
    };
    socket.on('connect_error', onConnectErr);
    return () => {
      socket.off('connect_error', onConnectErr);
    };
  }, [socket]);

  return (
    <AuthContext.Provider
      value={{
        user,
        appConfig,
        socket,
        loading,
        serverReady,
        login,
        register,
        logout,
        refreshUser,
        setAppConfig,
        activeMeetingId,
        setActiveMeetingId,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
