import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Video, Plus, LogIn, Users, MonitorUp, FolderUp, MessageSquareText, Clock } from 'lucide-react';
import { ROLES, formatDuration, type MeetingSummary } from '@connectdesk/shared';
import { useAuth, useToast } from '../lib/context.tsx';
import { api } from '../lib/api.ts';
import { Badge, Button, Card, Input, Modal, Toggle } from '../components/ui.tsx';

export function DashboardPage({ historyOnly = false }: { historyOnly?: boolean }) {
  const { user } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();

  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);

  // Create form
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [password, setPassword] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [maxParticipants, setMaxParticipants] = useState(30);

  // Join form
  const [joinCode, setJoinCode] = useState('');
  const [joinPassword, setJoinPassword] = useState('');

  const canCreate = user?.role === ROLES.TEACHER || user?.role === ROLES.SUPER_ADMIN;

  const loadMeetings = useCallback(async () => {
    try {
      const data = await api<{ meetings: MeetingSummary[] }>('/api/meetings');
      setMeetings(data.meetings);
    } catch (err) {
      push((err as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [push]);

  useEffect(() => {
    loadMeetings();
  }, [loadMeetings]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await api<{ meeting: MeetingSummary }>('/api/meetings', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          password,
          isPublic,
          maxParticipants: Number(maxParticipants),
        }),
      });
      push(`Meeting ${res.meeting.meetingCode} created`, 'success');
      setCreateOpen(false);
      navigate(`/meetings/${res.meeting.id}`);
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const handleJoin = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await api<{ meeting: MeetingSummary }>('/api/meetings/join', {
        method: 'POST',
        body: JSON.stringify({ meetingCode: joinCode.trim(), password: joinPassword || undefined }),
      });
      setJoinOpen(false);
      navigate(`/meetings/${res.meeting.id}`);
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const activeMeetings = meetings.filter((m) => m.status === 'ACTIVE');
  const endedMeetings = meetings.filter((m) => m.status === 'ENDED');
  const visibleList = historyOnly ? meetings : meetings.slice(0, 8);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-navy-950 p-6 text-white shadow-sm">
        <div>
          <h1 className="text-2xl font-bold">
            {historyOnly ? 'Meeting History' : `Welcome back, ${user?.fullName}`}
          </h1>
          <p className="mt-1 text-sm text-slate-300">
            User ID: <span className="font-mono font-semibold text-blue-300">{user?.userCode}</span> • Role:{' '}
            <span className="uppercase">{user?.role.replace('_', ' ')}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          {canCreate && (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              Create Meeting
            </Button>
          )}
          <Button variant="secondary" onClick={() => setJoinOpen(true)}>
            <LogIn className="h-4 w-4" />
            Join Meeting
          </Button>
        </div>
      </div>

      {!historyOnly && (
        <>
          {/* Quick stats */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="!p-0">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-emerald-50 p-3 text-emerald-600">
                  <Video className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-slate-900">{activeMeetings.length}</div>
                  <div className="text-xs text-slate-500">Active Meetings</div>
                </div>
              </div>
            </Card>
            <Card className="!p-0">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-blue-50 p-3 text-blue-600">
                  <MonitorUp className="h-5 w-5" />
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/screens')}
                  className="cursor-pointer text-left"
                >
                  <div className="text-sm font-bold text-slate-900">Screen Sharing</div>
                  <div className="text-xs text-slate-500">Multi-PC & full-screen</div>
                </button>
              </div>
            </Card>
            <Card className="!p-0">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-indigo-50 p-3 text-indigo-600">
                  <FolderUp className="h-5 w-5" />
                </div>
                <button type="button" onClick={() => navigate('/files')} className="cursor-pointer text-left">
                  <div className="text-sm font-bold text-slate-900">File Sharing</div>
                  <div className="text-xs text-slate-500">Secure class documents</div>
                </button>
              </div>
            </Card>
            <Card className="!p-0">
              <div className="flex items-center gap-3">
                <div className="rounded-lg bg-amber-50 p-3 text-amber-600">
                  <MessageSquareText className="h-5 w-5" />
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/live-text')}
                  className="cursor-pointer text-left"
                >
                  <div className="text-sm font-bold text-slate-900">Live Text</div>
                  <div className="text-xs text-slate-500">Marathi, Hindi & English</div>
                </button>
              </div>
            </Card>
          </div>
        </>
      )}

      {/* Meetings table */}
      <Card
        title={historyOnly ? `All Meetings (${meetings.length})` : 'Recent & Active Meetings'}
        subtitle={
          historyOnly
            ? `${activeMeetings.length} active • ${endedMeetings.length} completed`
            : 'Click any active meeting to enter the workspace'
        }
      >
        {loading ? (
          <div className="py-8 text-center text-sm text-slate-500">Loading meetings...</div>
        ) : visibleList.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No meetings yet. {canCreate ? 'Create your first meeting above.' : 'Use Join Meeting with a Meeting ID.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-slate-100 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2.5 pr-4">Meeting</th>
                  <th className="py-2.5 pr-4">ID</th>
                  <th className="py-2.5 pr-4">Host</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 pr-4">Participants</th>
                  <th className="py-2.5 pr-4">Duration</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleList.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-slate-900">{m.title}</div>
                      {m.description && <div className="truncate text-xs text-slate-500">{m.description}</div>}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-700">{m.meetingCode}</td>
                    <td className="py-3 pr-4 text-slate-700">
                      {m.host.fullName}
                      <span className="ml-1 font-mono text-xs text-slate-400">({m.host.userCode})</span>
                    </td>
                    <td className="py-3 pr-4">
                      <Badge
                        tone={m.status === 'ACTIVE' ? 'green' : m.status === 'SCHEDULED' ? 'blue' : 'slate'}
                      >
                        {m.status}
                      </Badge>
                    </td>
                    <td className="py-3 pr-4 text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5" /> {m.participantCount}/{m.maxParticipants}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5" /> {formatDuration(m.startedAt, m.endedAt)}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      {m.status !== 'ENDED' ? (
                        <Button size="sm" onClick={() => navigate(`/meetings/${m.id}`)}>
                          Open
                        </Button>
                      ) : (
                        <span className="text-xs text-slate-400">Ended</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Create meeting modal */}
      <Modal open={createOpen} title="Create New Meeting" onClose={() => setCreateOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Meeting Title"
            placeholder="e.g. MS Excel Batch A - Practical"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <Input
            label="Description (Optional)"
            placeholder="Topics or classroom notes"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Optional Password"
              type="password"
              placeholder="Leave empty for none"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Input
              label="Max Participants"
              type="number"
              min={2}
              max={100}
              value={maxParticipants}
              onChange={(e) => setMaxParticipants(Number(e.target.value))}
            />
          </div>
          <Toggle
            checked={isPublic}
            onChange={setIsPublic}
            label="Public Meeting"
            description="Visible to logged-in users in the meetings list"
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Start Meeting</Button>
          </div>
        </form>
      </Modal>

      {/* Join meeting modal */}
      <Modal open={joinOpen} title="Join Meeting" onClose={() => setJoinOpen(false)}>
        <form onSubmit={handleJoin} className="space-y-4">
          <Input
            label="Meeting ID"
            placeholder="CD-MTG-2026-0001"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
            required
            autoFocus
          />
          <Input
            label="Meeting Password (if required)"
            type="password"
            placeholder="Leave blank if public"
            value={joinPassword}
            onChange={(e) => setJoinPassword(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setJoinOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Join Now</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
