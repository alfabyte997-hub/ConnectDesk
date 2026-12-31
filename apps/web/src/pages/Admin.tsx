import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { UserPlus, Shield, Search } from 'lucide-react';
import {
  ROLES,
  type AppConfigPublic,
  type PublicUser,
  type RoleName,
  type ScreenQualityPreset,
} from '@connectdesk/shared';
import { api } from '../lib/api.ts';
import { useAuth, useToast } from '../lib/context.tsx';
import { Badge, Button, Card, Input, Modal, Select, Toggle } from '../components/ui.tsx';

interface AdminStats {
  totalUsers: number;
  activeUsers: number;
  totalMeetings: number;
  activeMeetings: number;
  totalFiles: number;
  activeShares: number;
}

interface LogRow {
  id: string;
  action: string;
  entity: string | null;
  ipAddress: string | null;
  createdAt: string;
  user: { userCode: string; fullName: string } | null;
}

export function AdminPage() {
  const { setAppConfig } = useAuth();
  const { push } = useToast();
  const [tab, setTab] = useState<'users' | 'settings' | 'logs'>('users');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [settings, setSettings] = useState<AppConfigPublic | null>(null);

  // Create user modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<RoleName>(ROLES.STUDENT);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<PublicUser | null>(null);
  const [resetPwd, setResetPwd] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const [sRes, uRes, cfgRes] = await Promise.all([
        api<AdminStats>('/api/users/admin/stats'),
        api<{ users: PublicUser[] }>(
          `/api/users/admin/list?q=${encodeURIComponent(search)}&role=${encodeURIComponent(roleFilter)}`,
        ),
        api<AppConfigPublic>('/api/users/admin/settings'),
      ]);
      setStats(sRes);
      setUsers(uRes.users);
      setSettings(cfgRes);
    } catch (err) {
      push((err as Error).message, 'error');
    }
  }, [search, roleFilter, push]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (tab === 'logs') {
      api<{ logs: LogRow[] }>('/api/users/admin/logs')
        .then((res) => setLogs(res.logs))
        .catch(() => {});
    }
  }, [tab]);

  const createUser = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await api<{ user: PublicUser; recoveryCode: string }>('/api/users/admin', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newName,
          username: newUsername,
          password: newPassword,
          role: newRole,
        }),
      });
      push(`Created ${res.user.userCode} (Recovery: ${res.recoveryCode})`, 'success');
      setCreateOpen(false);
      setNewName('');
      setNewUsername('');
      setNewPassword('');
      loadAll();
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const patchUser = async (id: string, body: Record<string, unknown>) => {
    try {
      await api(`/api/users/admin/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      push('User updated', 'success');
      loadAll();
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const saveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      const updated = await api<AppConfigPublic>('/api/users/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(settings),
      });
      setSettings(updated);
      setAppConfig(updated);
      document.title = `${updated.appName} — Collaboration Platform`;
      push('System settings saved', 'success');
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-navy-950">
            <Shield className="h-6 w-6 text-brand-600" />
            Admin Panel
          </h1>
          <p className="text-sm text-slate-500">Manage users, roles, registration modes, and audit logs</p>
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <UserPlus className="h-4 w-4" />
          Create Account
        </Button>
      </div>

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          {[
            ['Total Users', stats.totalUsers],
            ['Active Users', stats.activeUsers],
            ['Meetings', stats.totalMeetings],
            ['Active Now', stats.activeMeetings],
            ['Shared Files', stats.totalFiles],
            ['Live Screens', stats.activeShares],
          ].map(([label, val]) => (
            <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-2xl font-bold text-navy-950">{val}</div>
              <div className="text-xs text-slate-500">{label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 border-b border-slate-200 pb-2">
        {(['users', 'settings', 'logs'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`cursor-pointer rounded-lg px-4 py-2 text-sm font-medium capitalize ${
              tab === t ? 'bg-navy-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === 'users' && (
        <Card>
          <div className="mb-4 flex flex-wrap gap-3">
            <div className="relative min-w-[240px] flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by User ID, username, or name..."
                className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm"
              />
            </div>
            <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              <option value="">All Roles</option>
              <option value="SUPER_ADMIN">Super Admin</option>
              <option value="TEACHER">Teacher / Host</option>
              <option value="STUDENT">Student</option>
            </Select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2 pr-4">User ID</th>
                  <th className="py-2 pr-4">Name / Username</th>
                  <th className="py-2 pr-4">Role</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-3 pr-4 font-mono text-xs font-semibold text-brand-700">{u.userCode}</td>
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-slate-900">{u.fullName}</div>
                      <div className="text-xs text-slate-500">@{u.username}</div>
                    </td>
                    <td className="py-3 pr-4">
                      <select
                        value={u.role}
                        onChange={(e) => patchUser(u.id, { role: e.target.value })}
                        className="rounded border border-slate-300 px-2 py-1 text-xs"
                      >
                        <option value="STUDENT">STUDENT</option>
                        <option value="TEACHER">TEACHER</option>
                        <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                      </select>
                    </td>
                    <td className="py-3 pr-4">
                      <Badge tone={u.status === 'ACTIVE' ? 'green' : 'red'}>{u.status}</Badge>
                    </td>
                    <td className="space-x-2 py-3 text-right">
                      <Button size="sm" variant="secondary" onClick={() => setResetTarget(u)}>
                        Reset Password
                      </Button>
                      <Button
                        size="sm"
                        variant={u.status === 'ACTIVE' ? 'danger' : 'primary'}
                        onClick={() =>
                          patchUser(u.id, { status: u.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' })
                        }
                      >
                        {u.status === 'ACTIVE' ? 'Disable' : 'Enable'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === 'settings' && settings && (
        <Card title="Application Settings" subtitle="Changes apply immediately across Web and Desktop clients">
          <form onSubmit={saveSettings} className="max-w-lg space-y-4">
            <Input
              label="Application Name (Branding)"
              value={settings.appName}
              onChange={(e) => setSettings({ ...settings, appName: e.target.value })}
              required
            />
            <Input
              label="Max File Size (MB)"
              type="number"
              min={1}
              max={500}
              value={settings.maxFileSizeMb}
              onChange={(e) => setSettings({ ...settings, maxFileSizeMb: Number(e.target.value) })}
            />
            <Select
              label="Default Screen Share Quality"
              value={settings.defaultScreenQuality}
              onChange={(e) =>
                setSettings({ ...settings, defaultScreenQuality: e.target.value as ScreenQualityPreset })
              }
            >
              <option value="low">Classroom Saver (720p, 10 fps)</option>
              <option value="balanced">Balanced (720p, 15 fps)</option>
              <option value="high">Crisp Text (1080p, 15 fps)</option>
              <option value="motion">Smooth Video (1080p, 30 fps)</option>
            </Select>
            <Toggle
              checked={settings.publicRegistrationEnabled}
              onChange={(v) => setSettings({ ...settings, publicRegistrationEnabled: v })}
              label="Allow Open Self Registration"
              description="Disable to allow only admin-created accounts"
            />
            <Button type="submit">Save Settings</Button>
          </form>
        </Card>
      )}

      {tab === 'logs' && (
        <Card title="Activity Logs" subtitle="Recent authentication, meeting, file, and screen-consent events">
          <div className="divide-y divide-slate-100 text-xs">
            {logs.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-mono font-semibold text-navy-900">{l.action}</span>
                  <span className="ml-2 text-slate-600">
                    {l.user ? `${l.user.fullName} (${l.user.userCode})` : 'System / Guest'}
                  </span>
                </div>
                <div className="text-slate-400">
                  {l.ipAddress || ''} • {new Date(l.createdAt).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Create account modal */}
      <Modal open={createOpen} title="Create User Account" onClose={() => setCreateOpen(false)}>
        <form onSubmit={createUser} className="space-y-4">
          <Input label="Full Name" value={newName} onChange={(e) => setNewName(e.target.value)} required />
          <Input label="Username" value={newUsername} onChange={(e) => setNewUsername(e.target.value)} required />
          <Input
            label="Initial Password"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
          <Select label="Role" value={newRole} onChange={(e) => setNewRole(e.target.value as RoleName)}>
            <option value="STUDENT">Student / Participant</option>
            <option value="TEACHER">Teacher / Host</option>
            <option value="SUPER_ADMIN">Super Admin</option>
          </Select>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Account</Button>
          </div>
        </form>
      </Modal>

      {/* Admin-assisted password reset modal */}
      <Modal open={Boolean(resetTarget)} title="Reset User Password" onClose={() => setResetTarget(null)}>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!resetTarget) return;
            await patchUser(resetTarget.id, { resetPassword: resetPwd });
            setResetTarget(null);
            setResetPwd('');
          }}
          className="space-y-4"
        >
          <p className="text-sm text-slate-600">
            Set a new password for <strong>{resetTarget?.fullName}</strong> ({resetTarget?.userCode}). Their active
            sessions will be signed out.
          </p>
          <Input
            label="New Password"
            type="password"
            value={resetPwd}
            onChange={(e) => setResetPwd(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setResetTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Reset Password</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
