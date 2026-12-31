import { useCallback, useEffect, useState } from 'react';
import { Upload, Download, Trash2, Copy, Send, Eraser, Check } from 'lucide-react';
import {
  ALLOWED_FILE_EXTENSIONS,
  SOCKET_EVENTS,
  formatBytes,
  type SharedFileEntry,
  type SharedTextEntry,
} from '@connectdesk/shared';
import { api, downloadAuthorizedFile, getAccessToken, getApiBase } from '../lib/api.ts';
import { useAuth, useToast } from '../lib/context.tsx';
import { Badge, Button, Card, Select } from '../components/ui.tsx';

export interface SimpleParticipant {
  userId: string;
  userCode: string;
  fullName: string;
}

export function FileSharingPanel({
  meetingId,
  participants,
  canUpload,
  canDeleteAll,
}: {
  meetingId: string;
  participants: SimpleParticipant[];
  canUpload: boolean;
  canDeleteAll: boolean;
}) {
  const { user, appConfig, socket } = useAuth();
  const { push } = useToast();
  const [files, setFiles] = useState<SharedFileEntry[]>([]);
  const [recipientId, setRecipientId] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [downloadPct, setDownloadPct] = useState<Record<string, number>>({});

  const loadFiles = useCallback(async () => {
    try {
      const data = await api<{ files: SharedFileEntry[] }>(`/api/files/${meetingId}`);
      setFiles(data.files);
    } catch (err) {
      push((err as Error).message, 'error');
    }
  }, [meetingId, push]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  useEffect(() => {
    if (!socket) return;
    const onShared = (entry: SharedFileEntry) => {
      if (entry.meetingId === meetingId) {
        setFiles((prev) => (prev.some((f) => f.id === entry.id) ? prev : [entry, ...prev]));
      }
    };
    socket.on(SOCKET_EVENTS.FILE_SHARED, onShared);
    return () => {
      socket.off(SOCKET_EVENTS.FILE_SHARED, onShared);
    };
  }, [socket, meetingId]);

  const handleUpload = (file: File | undefined) => {
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    if (recipientId) form.append('recipientId', recipientId);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${getApiBase()}/api/files/${meetingId}/upload`);
    const token = getAccessToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.withCredentials = true;

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setUploadPct(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      setUploadPct(null);
      if (xhr.status >= 200 && xhr.status < 300) {
        const res = JSON.parse(xhr.responseText) as { file: SharedFileEntry };
        setFiles((prev) => (prev.some((f) => f.id === res.file.id) ? prev : [res.file, ...prev]));
        push('File shared successfully', 'success');
      } else {
        try {
          push(JSON.parse(xhr.responseText).error || 'Upload failed', 'error');
        } catch {
          push('Upload failed', 'error');
        }
      }
    };
    xhr.onerror = () => {
      setUploadPct(null);
      push('Network error during upload', 'error');
    };
    xhr.send(form);
  };

  const handleDownload = async (f: SharedFileEntry) => {
    try {
      await downloadAuthorizedFile(f.id, f.originalName, (pct) => {
        setDownloadPct((prev) => ({ ...prev, [f.id]: pct }));
      });
      setTimeout(() => {
        setDownloadPct((prev) => {
          const next = { ...prev };
          delete next[f.id];
          return next;
        });
      }, 1500);
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const handleDelete = async (fileId: string) => {
    try {
      await api(`/api/files/${fileId}`, { method: 'DELETE' });
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      push('File removed', 'info');
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  return (
    <Card
      title="Shared Files"
      subtitle={`Max ${appConfig.maxFileSizeMb} MB • Allowed: ${ALLOWED_FILE_EXTENSIONS.join(', ').toUpperCase()}`}
    >
      {canUpload ? (
        <div className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4">
          <div className="min-w-[200px] flex-1">
            <Select
              label="Share With"
              value={recipientId}
              onChange={(e) => setRecipientId(e.target.value)}
            >
              <option value="">All Participants</option>
              {participants
                .filter((p) => p.userId !== user?.id)
                .map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.fullName} ({p.userCode})
                  </option>
                ))}
            </Select>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-brand-700">
            <Upload className="h-4 w-4" />
            <span>Select & Upload File</span>
            <input
              type="file"
              className="hidden"
              accept={ALLOWED_FILE_EXTENSIONS.map((e) => `.${e}`).join(',')}
              onChange={(e) => {
                handleUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
          {uploadPct !== null && (
            <div className="w-full">
              <div className="mb-1 flex justify-between text-xs text-slate-600">
                <span>Uploading...</span>
                <span>{uploadPct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                <div className="h-full bg-brand-600 transition-all" style={{ width: `${uploadPct}%` }} />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Host has disabled participant file uploads for this meeting. You can still download shared files.
        </div>
      )}

      {files.length === 0 ? (
        <div className="py-8 text-center text-sm text-slate-500">No files shared in this meeting yet.</div>
      ) : (
        <div className="divide-y divide-slate-100">
          {files.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-semibold text-slate-900">{f.originalName}</span>
                  <Badge tone="blue">{f.extension.toUpperCase()}</Badge>
                  {f.recipientName ? (
                    <Badge tone="amber">To: {f.recipientName}</Badge>
                  ) : (
                    <Badge tone="slate">All</Badge>
                  )}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {formatBytes(f.sizeBytes)} • Shared by {f.uploaderName} •{' '}
                  {new Date(f.createdAt).toLocaleTimeString()}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => handleDownload(f)}>
                  <Download className="h-3.5 w-3.5" />
                  {downloadPct[f.id] !== undefined ? `${downloadPct[f.id]}%` : 'Download'}
                </Button>
                {(canDeleteAll || f.uploaderId === user?.id) && (
                  <Button size="sm" variant="ghost" onClick={() => handleDelete(f.id)} title="Delete file">
                    <Trash2 className="h-4 w-4 text-red-600" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function LiveTextPanel({
  meetingId,
  canPublish,
  canClear,
  onTextsChange,
}: {
  meetingId: string;
  canPublish: boolean;
  canClear: boolean;
  onTextsChange?: (texts: SharedTextEntry[]) => void;
}) {
  const { socket } = useAuth();
  const { push } = useToast();
  const [texts, setTexts] = useState<SharedTextEntry[]>([]);
  const [draft, setDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await api<{ texts: SharedTextEntry[] }>(`/api/meetings/${meetingId}/texts`);
        setTexts(res.texts);
        onTextsChange?.(res.texts);
      } catch (err) {
        push((err as Error).message, 'error');
      }
    })();
  }, [meetingId, push, onTextsChange]);

  useEffect(() => {
    if (!socket) return;
    const onReceived = (entry: SharedTextEntry) => {
      if (entry.meetingId === meetingId) {
        setTexts((prev) => {
          const next = [entry, ...prev];
          onTextsChange?.(next);
          return next;
        });
      }
    };
    const onCleared = (payload: { meetingId: string }) => {
      if (payload.meetingId === meetingId) {
        setTexts([]);
        onTextsChange?.([]);
      }
    };
    socket.on(SOCKET_EVENTS.TEXT_RECEIVED, onReceived);
    socket.on(SOCKET_EVENTS.TEXT_CLEARED, onCleared);
    return () => {
      socket.off(SOCKET_EVENTS.TEXT_RECEIVED, onReceived);
      socket.off(SOCKET_EVENTS.TEXT_CLEARED, onCleared);
    };
  }, [socket, meetingId, onTextsChange]);

  const publish = async () => {
    const content = draft.trim();
    if (!content) return;
    if (socket?.connected) {
      socket.emit(SOCKET_EVENTS.TEXT_PUBLISH, { meetingId, content, isLiveBanner: true });
      setDraft('');
      return;
    }
    try {
      const res = await api<{ text: SharedTextEntry }>(`/api/meetings/${meetingId}/texts`, {
        method: 'POST',
        body: JSON.stringify({ content, isLiveBanner: true }),
      });
      setTexts((prev) => {
        const next = [res.text, ...prev];
        onTextsChange?.(next);
        return next;
      });
      setDraft('');
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const clearAll = () => {
    socket?.emit(SOCKET_EVENTS.TEXT_CLEAR, { meetingId });
  };

  const copyText = async (id: string, content: string) => {
    await navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <Card
      title="Live Text Sharing"
      subtitle="Supports Marathi (मराठी), Hindi (हिंदी), English & full Unicode in real time"
      action={
        canClear && texts.length > 0 ? (
          <Button size="sm" variant="secondary" onClick={clearAll}>
            <Eraser className="h-3.5 w-3.5" />
            Clear All
          </Button>
        ) : undefined
      }
    >
      {canPublish && (
        <div className="mb-5 space-y-2">
          <textarea
            rows={3}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Write instructions here... (e.g. Open Microsoft Excel / मायक्रोसॉफ्ट एक्सेल उघडा / नई वर्कबुक बनाएं)"
            className="w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/15"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) publish();
            }}
          />
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">Tip: Press Ctrl+Enter to broadcast instantly</span>
            <Button size="sm" onClick={publish} disabled={!draft.trim()}>
              <Send className="h-3.5 w-3.5" />
              Share Live Text
            </Button>
          </div>
        </div>
      )}

      {texts.length === 0 ? (
        <div className="py-8 text-center text-sm text-slate-500">No shared instructions yet.</div>
      ) : (
        <div className="space-y-3">
          {texts.map((t, idx) => (
            <div
              key={t.id}
              className={`rounded-xl border p-4 ${
                idx === 0 ? 'border-brand-200 bg-brand-50/70' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="mb-2 flex items-center justify-between gap-2 text-xs text-slate-500">
                <div>
                  <span className="font-semibold text-slate-800">{t.authorName}</span> ({t.authorCode}) •{' '}
                  {new Date(t.createdAt).toLocaleTimeString()}
                  {idx === 0 && (
                    <span className="ml-2 rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                      LIVE
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => copyText(t.id, t.content)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-slate-600 hover:bg-white"
                >
                  {copiedId === t.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedId === t.id ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-900">{t.content}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
