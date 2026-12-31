import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { KeyRound, Laptop, Trash2, Server } from 'lucide-react';
import { api, getApiBase, initApiBase, isDesktop } from '../lib/api.ts';
import { useAuth, useToast } from '../lib/context.tsx';
import { Badge, Button, Card, Input } from '../components/ui.tsx';

interface SessionRow {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  lastActiveAt: string;
  revokedAt: string | null;
  createdAt: string;
  isCurrent: boolean;
}

export function AccountPage({ mode = 'profile' }: { mode?: 'profile' | 'settings' }) {
  const { user, appConfig, refreshUser } = useAuth();
  const { push } = useToast();

  // Profile
  const [fullName, setFullName] = useState(user?.fullName || '');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState(user?.phone || '');

  // Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [newRecovery, setNewRecovery] = useState<string | null>(null);

  // Sessions
  const [sessions, setSessions] = useState<SessionRow[]>([]);

  // Desktop server config
  const [serverUrl, setServerUrl] = useState(getApiBase() || 'http://localhost:4000');

  const loadSessions = useCallback(async () => {
    try {
      const res = await api<{ sessions: SessionRow[] }>('/api/users/me/sessions');
      setSessions(res.sessions);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (mode === 'settings') loadSessions();
  }, [mode, loadSessions]);

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ fullName, email, phone }),
      });
      await refreshUser();
      push('Profile updated', 'success');
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      push('Password updated. Other sessions signed out.', 'success');
      loadSessions();
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const rotateRecovery = async () => {
    try {
      const res = await api<{ recoveryCode: string }>('/api/auth/recovery-code', { method: 'POST' });
      setNewRecovery(res.recoveryCode);
      push('New recovery code generated — save it now!', 'success');
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const revokeSession = async (id: string) => {
    await api(`/api/users/me/sessions/${id}`, { method: 'DELETE' });
    loadSessions();
    push('Session revoked', 'info');
  };

  const saveDesktopServer = async () => {
    if (!window.connectDesk) return;
    await window.connectDesk.setServerUrl(serverUrl.trim());
    await initApiBase();
    push('Server URL saved. Restarting view...', 'success');
    window.location.reload();
  };

  if (mode === 'profile') {
    return (
      <div className="mx-auto max-w-3xl space-y-6">
        <Card title="My Profile" subtitle="Manage your independent account details">
          <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-navy-900 text-lg font-bold text-white">
              {user?.fullName?.slice(0, 1).toUpperCase()}
            </div>
            <div>
              <div className="font-bold text-slate-900">{user?.fullName}</div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-mono font-semibold text-brand-700">{user?.userCode}</span>
                <span>@{user?.username}</span>
                <Badge tone="blue">{user?.role.replace('_', ' ')}</Badge>
                <Badge tone={user?.status === 'ACTIVE' ? 'green' : 'red'}>{user?.status}</Badge>
              </div>
            </div>
          </div>

          <form onSubmit={saveProfile} className="space-y-4">
            <Input label="Full Name" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Input
                label="Email (Optional)"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <Input label="Mobile (Optional)" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <Button type="submit">Save Changes</Button>
          </form>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Card title="Change Password" subtitle="Signed-in sessions on other devices will be logged out">
        <form onSubmit={changePassword} className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Input
            label="Current Password"
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
          />
          <Input
            label="New Password"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
          <Input
            label="Confirm New Password"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
          <div className="sm:col-span-3">
            <Button type="submit">Update Password</Button>
          </div>
        </form>
      </Card>

      <Card title="Account Recovery Code" subtitle="Used to reset your password when email is not configured">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">
            Generating a new code immediately replaces any previous recovery code.
          </p>
          <Button variant="secondary" onClick={rotateRecovery}>
            <KeyRound className="h-4 w-4" />
            Generate New Code
          </Button>
        </div>
        {newRecovery && (
          <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 font-mono text-lg font-bold tracking-wider text-brand-700">
            {newRecovery}
          </div>
        )}
      </Card>

      {isDesktop && (
        <Card title="Desktop Server Connection" subtitle="Switch between classroom LAN and Internet servers">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[260px] flex-1">
              <Input
                label="Server URL"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="http://192.168.1.100:3000"
              />
            </div>
            <Button onClick={saveDesktopServer}>
              <Server className="h-4 w-4" />
              Save & Reconnect
            </Button>
          </div>
        </Card>
      )}

      <Card
        title="Platform Defaults"
        subtitle={`Configured by ${appConfig.appName} administrator`}
      >
        <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-lg bg-slate-50 p-3">
            <div className="text-xs text-slate-500">App Name</div>
            <div className="font-semibold text-slate-900">{appConfig.appName}</div>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <div className="text-xs text-slate-500">Max File Upload</div>
            <div className="font-semibold text-slate-900">{appConfig.maxFileSizeMb} MB</div>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <div className="text-xs text-slate-500">Default Screen Quality</div>
            <div className="font-semibold capitalize text-slate-900">{appConfig.defaultScreenQuality}</div>
          </div>
        </div>
      </Card>

      <Card title="Login History & Active Sessions">
        <div className="divide-y divide-slate-100">
          {sessions.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <div className="flex items-start gap-2.5">
                <Laptop className="mt-0.5 h-4 w-4 text-slate-400" />
                <div>
                  <div className="flex items-center gap-2 font-medium text-slate-900">
                    <span>{s.ipAddress || 'Unknown IP'}</span>
                    {s.isCurrent && <Badge tone="green">Current</Badge>}
                    {s.revokedAt && <Badge tone="slate">Revoked</Badge>}
                  </div>
                  <div className="max-w-md truncate text-xs text-slate-500">
                    {s.userAgent || 'Unknown browser'} • Last active {new Date(s.lastActiveAt).toLocaleString()}
                  </div>
                </div>
              </div>
              {!s.revokedAt && !s.isCurrent && (
                <Button size="sm" variant="ghost" onClick={() => revokeSession(s.id)}>
                  <Trash2 className="h-4 w-4 text-red-600" />
                  Revoke
                </Button>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
