import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Room,
  RoomEvent,
  Track,
  ConnectionQuality,
  type RemoteParticipant,
  type LocalParticipant,
} from 'livekit-client';
import {
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  MonitorUp,
  MonitorOff,
  Users,
  FolderUp,
  MessageSquareText,
  PhoneOff,
  Link2,
  UserX,
  VolumeX,
  Settings2,
  Wifi,
} from 'lucide-react';
import {
  ROLES,
  SCREEN_QUALITY_PRESETS,
  SOCKET_EVENTS,
  type MeetingPermissions,
  type MeetingSummary,
  type RoleName,
  type ScreenQualityPreset,
  type ScreenShareEntry,
  type SharedTextEntry,
} from '@connectdesk/shared';
import { api, ApiError, isDesktop } from '../lib/api.ts';
import { useAuth, useToast } from '../lib/context.tsx';
import { Badge, Button, Card, Input, Modal, Select, Toggle } from '../components/ui.tsx';
import { ScreenViewerPanel, VideoTrackView, type ActiveScreenTile } from './ScreenViewer.tsx';
import { FileSharingPanel, LiveTextPanel } from './FileAndText.tsx';

interface MeetingParticipantRow {
  userId: string;
  userCode: string;
  fullName: string;
  role: RoleName;
  isMuted: boolean;
  isOnline: boolean;
  joinedAt: string;
}

interface PendingScreenRequest {
  permissionId: string;
  meetingId: string;
  requesterId: string;
  requesterName: string;
  requesterCode: string;
  message: string;
}

function qualityColor(q?: ConnectionQuality) {
  if (q === ConnectionQuality.Excellent || q === ConnectionQuality.Good) return 'text-emerald-500';
  if (q === ConnectionQuality.Poor) return 'text-amber-500';
  return 'text-slate-400';
}

function ParticipantTile({
  participant,
  isLocal,
  isSpeaking,
  quality,
}: {
  participant: RemoteParticipant | LocalParticipant;
  isLocal: boolean;
  isSpeaking: boolean;
  quality?: ConnectionQuality;
}) {
  const camPub = participant.getTrackPublication(Track.Source.Camera);
  const micPub = participant.getTrackPublication(Track.Source.Microphone);
  const videoTrack = camPub && !camPub.isMuted ? camPub.track : undefined;
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (isLocal || !el || !micPub?.track) return;
    micPub.track.attach(el);
    return () => {
      micPub.track?.detach(el);
    };
  }, [isLocal, micPub?.track]);

  const initials = (participant.name || 'U')
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  return (
    <div
      className={`relative aspect-video overflow-hidden rounded-xl border-2 bg-navy-950 transition ${
        isSpeaking ? 'border-emerald-400 shadow-md shadow-emerald-500/20' : 'border-slate-800'
      }`}
    >
      {videoTrack ? (
        <VideoTrackView track={videoTrack} />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-navy-900 to-navy-800">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-600/80 text-lg font-bold text-white">
            {initials}
          </div>
        </div>
      )}
      {!isLocal && <audio ref={audioRef} autoPlay />}

      <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2">
        <span className="truncate rounded-md bg-slate-950/75 px-2 py-0.5 text-xs font-medium text-white backdrop-blur">
          {participant.name || participant.identity} {isLocal ? '(You)' : ''}
        </span>
        <div className="flex items-center gap-1 rounded-md bg-slate-950/75 px-1.5 py-0.5 text-white">
          <Wifi className={`h-3 w-3 ${qualityColor(quality)}`} />
          {!micPub || micPub.isMuted ? (
            <MicOff className="h-3 w-3 text-red-400" />
          ) : (
            <Mic className="h-3 w-3 text-emerald-400" />
          )}
        </div>
      </div>
    </div>
  );
}

export function MeetingWorkspacePage() {
  const { meetingId } = useParams<{ meetingId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, appConfig, socket, setActiveMeetingId } = useAuth();
  const { push } = useToast();

  const [meeting, setMeeting] = useState<MeetingSummary | null>(null);
  const [participants, setParticipants] = useState<MeetingParticipantRow[]>([]);
  const [screenShares, setScreenShares] = useState<ScreenShareEntry[]>([]);
  const [canShareScreen, setCanShareScreen] = useState(false);
  const [latestBanner, setLatestBanner] = useState<SharedTextEntry | null>(null);
  const [tab, setTab] = useState<'room' | 'screens' | 'files' | 'text' | 'people'>('room');

  // Password prompt when joining protected meeting via link
  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [joinPassword, setJoinPassword] = useState('');
  const [joinError, setJoinError] = useState('');

  // LiveKit WebRTC state
  const roomRef = useRef<Room | null>(null);
  const [rtcState, setRtcState] = useState<'idle' | 'connecting' | 'connected' | 'offline'>('idle');
  const [rtcVersion, setRtcVersion] = useState(0);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [sharingLocal, setSharingLocal] = useState(false);
  const [activeSpeakers, setActiveSpeakers] = useState<Set<string>>(new Set());
  const [qualities, setQualities] = useState<Record<string, ConnectionQuality>>({});
  const [quality, setQuality] = useState<ScreenQualityPreset>(appConfig.defaultScreenQuality);

  // Device selection
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedMic, setSelectedMic] = useState('');
  const [selectedCam, setSelectedCam] = useState('');
  const [selectedSpeaker, setSelectedSpeaker] = useState('');

  // Student screen-share consent prompt
  const [incomingReq, setIncomingReq] = useState<PendingScreenRequest | null>(null);

  const isHostOrAdmin =
    Boolean(meeting && user) &&
    (user!.role === ROLES.SUPER_ADMIN || meeting!.host.id === user!.id);
  const isTeacher = user?.role === ROLES.TEACHER;

  const connectLiveKit = useCallback(
    async (lkUrl: string, lkToken: string) => {
      if (roomRef.current) {
        await roomRef.current.disconnect().catch(() => {});
      }
      setRtcState('connecting');
      const room = new Room({
        adaptiveStream: true,
        dynacast: true,
        videoCaptureDefaults: { resolution: { width: 1280, height: 720 } },
      });

      const bump = () => setRtcVersion((v) => v + 1);

      room
        .on(RoomEvent.ParticipantConnected, bump)
        .on(RoomEvent.ParticipantDisconnected, bump)
        .on(RoomEvent.TrackSubscribed, bump)
        .on(RoomEvent.TrackUnsubscribed, bump)
        .on(RoomEvent.TrackMuted, bump)
        .on(RoomEvent.TrackUnmuted, bump)
        .on(RoomEvent.LocalTrackPublished, bump)
        .on(RoomEvent.LocalTrackUnpublished, (pub) => {
          if (pub.source === Track.Source.ScreenShare) {
            setSharingLocal(false);
            socket?.emit(SOCKET_EVENTS.SCREEN_STOPPED, { meetingId: meeting?.id || meetingId });
          }
          bump();
        })
        .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
          setActiveSpeakers(new Set(speakers.map((s) => s.identity)));
        })
        .on(RoomEvent.ConnectionQualityChanged, (q, p) => {
          setQualities((prev) => ({ ...prev, [p.identity]: q }));
        })
        .on(RoomEvent.Disconnected, () => {
          setRtcState('offline');
          bump();
        })
        .on(RoomEvent.Reconnected, () => {
          setRtcState('connected');
          bump();
        });

      roomRef.current = room;
      try {
        await room.connect(lkUrl, lkToken);
        setRtcState('connected');
        bump();
      } catch (err) {
        console.warn('LiveKit SFU unreachable:', err);
        setRtcState('offline');
        push('LiveKit media server unreachable — signaling, files & live text remain active.', 'info');
      }
    },
    [socket, meeting?.id, meetingId, push],
  );

  const joinAndLoad = useCallback(
    async (pwd?: string) => {
      if (!meetingId) return;
      setJoinError('');
      try {
        let codeToJoin = meetingId;
        // If meetingId is a DB cuid, fetch details first or join directly if it looks like CD-MTG-...
        let detail: {
          meeting: MeetingSummary;
          canShareScreen: boolean;
          participants: MeetingParticipantRow[];
          screenShares: ScreenShareEntry[];
          pendingScreenRequests: PendingScreenRequest[];
        } | null = null;

        try {
          detail = await api(`/api/meetings/${meetingId}`);
          if (detail) codeToJoin = detail.meeting.meetingCode;
        } catch {
          // User may not be a participant yet; proceed with join using code
        }

        const joinRes = await api<{
          meeting: MeetingSummary;
          livekit: { url: string; token: string; canShareScreen: boolean };
        }>('/api/meetings/join', {
          method: 'POST',
          body: JSON.stringify({
            meetingCode: codeToJoin,
            password: pwd || undefined,
            inviteToken: searchParams.get('invite') || undefined,
          }),
        });

        setPasswordNeeded(false);
        setMeeting(joinRes.meeting);
        setActiveMeetingId(joinRes.meeting.id);
        setCanShareScreen(joinRes.livekit.canShareScreen);

        const freshDetail = await api<typeof detail>(`/api/meetings/${joinRes.meeting.id}`);
        if (freshDetail) {
          setParticipants(freshDetail.participants);
          setScreenShares(freshDetail.screenShares);
          if (freshDetail.pendingScreenRequests?.length) {
            setIncomingReq(freshDetail.pendingScreenRequests[0]);
          }
        }

        const textsRes = await api<{ texts: SharedTextEntry[] }>(`/api/meetings/${joinRes.meeting.id}/texts`);
        setLatestBanner(textsRes.texts[0] || null);

        await connectLiveKit(joinRes.livekit.url, joinRes.livekit.token);
      } catch (err) {
        if (err instanceof ApiError && err.data.passwordRequired) {
          setPasswordNeeded(true);
          setJoinError(err.message);
          return;
        }
        push((err as Error).message, 'error');
        navigate('/');
      }
    },
    [meetingId, searchParams, connectLiveKit, setActiveMeetingId, push, navigate],
  );

  useEffect(() => {
    joinAndLoad();
    return () => {
      roomRef.current?.disconnect().catch(() => {});
      roomRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingId]);

  // Socket.IO room signaling & consent handlers
  useEffect(() => {
    if (!socket || !meeting?.id) return;
    socket.emit(SOCKET_EVENTS.JOIN_ROOM, { meetingId: meeting.id });

    const onParticipants = (p: { meetingId: string; participants: MeetingParticipantRow[] }) => {
      if (p.meetingId === meeting.id) setParticipants(p.participants);
    };
    const onScreens = (p: { meetingId: string; screenShares: ScreenShareEntry[] }) => {
      if (p.meetingId === meeting.id) setScreenShares(p.screenShares);
    };
    const onPerms = (p: { meetingId: string; permissions: MeetingPermissions }) => {
      if (p.meetingId === meeting.id) {
        setMeeting((prev) => (prev ? { ...prev, permissions: p.permissions } : prev));
        if (p.permissions.allowStudentScreenShare) setCanShareScreen(true);
      }
    };
    const onReqReceived = (req: PendingScreenRequest) => {
      if (req.meetingId === meeting.id) {
        setIncomingReq(req);
        if (isDesktop && window.connectDesk) {
          window.connectDesk.notify('Screen Share Request', req.message);
        }
      }
    };
    const onPermUpdated = (p: { targetName: string; status: string }) => {
      push(`${p.targetName} ${p.status.toLowerCase()} your screen share request`, p.status === 'ACCEPTED' ? 'success' : 'info');
    };
    const onRevoke = async () => {
      if (roomRef.current) {
        await roomRef.current.localParticipant.setScreenShareEnabled(false).catch(() => {});
      }
      setSharingLocal(false);
      setCanShareScreen(false);
      push('Screen sharing was stopped by the host.', 'info');
    };
    const onMuted = async (p: { muted: boolean }) => {
      if (p.muted && roomRef.current) {
        await roomRef.current.localParticipant.setMicrophoneEnabled(false).catch(() => {});
        setMicOn(false);
        push('You were muted by the host.', 'info');
      }
    };
    const onRemoved = () => {
      push('You were removed from this meeting.', 'error');
      navigate('/');
    };
    const onEnded = () => {
      push('The host has ended this meeting.', 'info');
      navigate('/');
    };
    const onText = (entry: SharedTextEntry) => {
      if (entry.meetingId === meeting.id && entry.isLiveBanner) setLatestBanner(entry);
    };
    const onTextCleared = (p: { meetingId: string }) => {
      if (p.meetingId === meeting.id) setLatestBanner(null);
    };
    const onError = (p: { error: string }) => push(p.error, 'error');

    socket.on(SOCKET_EVENTS.PARTICIPANTS_UPDATED, onParticipants);
    socket.on(SOCKET_EVENTS.SCREEN_LIST_UPDATED, onScreens);
    socket.on(SOCKET_EVENTS.PERMISSIONS_UPDATED, onPerms);
    socket.on(SOCKET_EVENTS.SCREEN_REQUEST_RECEIVED, onReqReceived);
    socket.on(SOCKET_EVENTS.SCREEN_PERMISSION_UPDATED, onPermUpdated);
    socket.on(SOCKET_EVENTS.SCREEN_REVOKE, onRevoke);
    socket.on(SOCKET_EVENTS.MUTED_BY_HOST, onMuted);
    socket.on(SOCKET_EVENTS.PARTICIPANT_REMOVED, onRemoved);
    socket.on(SOCKET_EVENTS.MEETING_ENDED, onEnded);
    socket.on(SOCKET_EVENTS.TEXT_RECEIVED, onText);
    socket.on(SOCKET_EVENTS.TEXT_CLEARED, onTextCleared);
    socket.on(SOCKET_EVENTS.ERROR, onError);

    return () => {
      socket.emit(SOCKET_EVENTS.LEAVE_ROOM, { meetingId: meeting.id });
      socket.off(SOCKET_EVENTS.PARTICIPANTS_UPDATED, onParticipants);
      socket.off(SOCKET_EVENTS.SCREEN_LIST_UPDATED, onScreens);
      socket.off(SOCKET_EVENTS.PERMISSIONS_UPDATED, onPerms);
      socket.off(SOCKET_EVENTS.SCREEN_REQUEST_RECEIVED, onReqReceived);
      socket.off(SOCKET_EVENTS.SCREEN_PERMISSION_UPDATED, onPermUpdated);
      socket.off(SOCKET_EVENTS.SCREEN_REVOKE, onRevoke);
      socket.off(SOCKET_EVENTS.MUTED_BY_HOST, onMuted);
      socket.off(SOCKET_EVENTS.PARTICIPANT_REMOVED, onRemoved);
      socket.off(SOCKET_EVENTS.MEETING_ENDED, onEnded);
      socket.off(SOCKET_EVENTS.TEXT_RECEIVED, onText);
      socket.off(SOCKET_EVENTS.TEXT_CLEARED, onTextCleared);
      socket.off(SOCKET_EVENTS.ERROR, onError);
    };
  }, [socket, meeting?.id, navigate, push]);

  const toggleMic = async () => {
    const room = roomRef.current;
    if (!room || rtcState !== 'connected') {
      push('Connect to LiveKit SFU to use audio.', 'info');
      return;
    }
    try {
      const next = !micOn;
      await room.localParticipant.setMicrophoneEnabled(next, selectedMic ? { deviceId: selectedMic } : undefined);
      setMicOn(next);
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const toggleCam = async () => {
    const room = roomRef.current;
    if (!room || rtcState !== 'connected') {
      push('Connect to LiveKit SFU to use video.', 'info');
      return;
    }
    try {
      const next = !camOn;
      await room.localParticipant.setCameraEnabled(next, selectedCam ? { deviceId: selectedCam } : undefined);
      setCamOn(next);
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const startScreenShare = async (desktopSourceId?: string, sourceLabel = 'Screen') => {
    const room = roomRef.current;
    if (!room || rtcState !== 'connected' || !meeting) {
      push('LiveKit media server must be connected to share screens.', 'info');
      return;
    }
    try {
      const preset = SCREEN_QUALITY_PRESETS[quality];
      if (desktopSourceId) {
        // Electron explicit desktopCapturer stream
        const stream = await (navigator.mediaDevices as MediaDevices).getUserMedia({
          audio: false,
          video: {
            mandatory: {
              chromeMediaSource: 'desktop',
              chromeMediaSourceId: desktopSourceId,
              maxWidth: preset.width,
              maxHeight: preset.height,
              maxFrameRate: preset.frameRate,
            },
          } as unknown as MediaTrackConstraints,
        });
        const videoTrack = stream.getVideoTracks()[0];
        await room.localParticipant.publishTrack(videoTrack, {
          name: sourceLabel,
          source: Track.Source.ScreenShare,
          simulcast: false,
          videoEncoding: { maxBitrate: preset.maxBitrate, maxFramerate: preset.frameRate },
        });
      } else {
        await room.localParticipant.setScreenShareEnabled(true, {
          audio: true,
          resolution: { width: preset.width, height: preset.height, frameRate: preset.frameRate },
        });
      }
      setSharingLocal(true);
      socket?.emit(SOCKET_EVENTS.SCREEN_STARTED, { meetingId: meeting.id, sourceLabel, quality });
      setTab('screens');
      push('You are now sharing your screen', 'success');
    } catch (err) {
      push(`Screen share cancelled or blocked: ${(err as Error).message}`, 'info');
    }
  };

  const stopScreenShare = async () => {
    const room = roomRef.current;
    if (!room || !meeting) return;
    await room.localParticipant.setScreenShareEnabled(false).catch(() => {});
    room.localParticipant.trackPublications.forEach((pub) => {
      if (pub.source === Track.Source.ScreenShare && pub.track) {
        room.localParticipant.unpublishTrack(pub.track).catch(() => {});
      }
    });
    setSharingLocal(false);
    socket?.emit(SOCKET_EVENTS.SCREEN_STOPPED, { meetingId: meeting.id });
    push('Screen sharing stopped', 'info');
  };

  const respondScreenRequest = async (accepted: boolean) => {
    if (!incomingReq || !socket || !meeting) return;
    const req = incomingReq;
    setIncomingReq(null);
    socket.emit(SOCKET_EVENTS.SCREEN_RESPOND, { permissionId: req.permissionId, accepted });
    if (accepted) {
      // Refresh LiveKit token so SFU now allows SCREEN_SHARE publish
      try {
        const refreshed = await api<{ url: string; token: string; canShareScreen: boolean }>(
          `/api/meetings/${meeting.id}/token`,
          { method: 'POST' },
        );
        setCanShareScreen(refreshed.canShareScreen);
        await connectLiveKit(refreshed.url, refreshed.token);
        await startScreenShare();
      } catch (err) {
        push((err as Error).message, 'error');
      }
    }
  };

  const openDevices = async () => {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setAudioInputs(list.filter((d) => d.kind === 'audioinput'));
      setVideoInputs(list.filter((d) => d.kind === 'videoinput'));
      setAudioOutputs(list.filter((d) => d.kind === 'audiooutput'));
      setDevicesOpen(true);
    } catch {
      push('Cannot list media devices', 'error');
    }
  };

  const applyDevices = async () => {
    const room = roomRef.current;
    if (room) {
      if (selectedMic) await room.switchActiveDevice('audioinput', selectedMic).catch(() => {});
      if (selectedCam) await room.switchActiveDevice('videoinput', selectedCam).catch(() => {});
      if (selectedSpeaker) await room.switchActiveDevice('audiooutput', selectedSpeaker).catch(() => {});
    }
    setDevicesOpen(false);
    push('Media devices updated', 'success');
  };

  const copyInviteLink = async () => {
    if (!meeting) return;
    try {
      const res = await api<{ inviteUrl: string }>(`/api/meetings/${meeting.id}/invite`, { method: 'POST' });
      await navigator.clipboard.writeText(res.inviteUrl);
      push('Invite link copied to clipboard', 'success');
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const updatePermission = async (patch: Partial<MeetingPermissions>) => {
    if (!meeting) return;
    try {
      const res = await api<{ permissions: MeetingPermissions }>(`/api/meetings/${meeting.id}/permissions`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setMeeting({ ...meeting, permissions: res.permissions });
    } catch (err) {
      push((err as Error).message, 'error');
    }
  };

  const handleLeave = async () => {
    if (meeting) await api(`/api/meetings/${meeting.id}/leave`, { method: 'POST' }).catch(() => {});
    await roomRef.current?.disconnect().catch(() => {});
    navigate('/');
  };

  const handleEnd = async () => {
    if (!meeting) return;
    await api(`/api/meetings/${meeting.id}/end`, { method: 'POST' });
    navigate('/');
  };

  // Build LiveKit participant + screen tile lists (recomputed on rtcVersion)
  void rtcVersion;
  const room = roomRef.current;
  const allParticipants: Array<{ p: LocalParticipant | RemoteParticipant; isLocal: boolean }> = room && rtcState === 'connected'
    ? [
        { p: room.localParticipant, isLocal: true },
        ...Array.from(room.remoteParticipants.values()).map((p) => ({ p, isLocal: false })),
      ]
    : [];

  const screenTiles: ActiveScreenTile[] = [];
  for (const { p, isLocal } of allParticipants) {
    const pub = p.getTrackPublication(Track.Source.ScreenShare);
    if (pub?.track) {
      const meta = screenShares.find((s) => s.userId === p.identity);
      screenTiles.push({
        key: `${p.identity}-screen`,
        userId: p.identity,
        label: meta ? `${meta.fullName} (${meta.userCode})` : p.name || p.identity,
        sublabel: meta?.sourceLabel,
        track: pub.track,
        publication: pub,
        isLocal,
        meta,
      });
    }
  }

  if (passwordNeeded) {
    return (
      <div className="mx-auto mt-16 max-w-md">
        <Card title="Meeting Password Required" subtitle={`Enter password for ${meetingId}`}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              joinAndLoad(joinPassword);
            }}
            className="space-y-4"
          >
            {joinError && <p className="text-sm text-red-600">{joinError}</p>}
            <Input
              label="Password"
              type="password"
              value={joinPassword}
              onChange={(e) => setJoinPassword(e.target.value)}
              required
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => navigate('/')}>
                Cancel
              </Button>
              <Button type="submit">Join Meeting</Button>
            </div>
          </form>
        </Card>
      </div>
    );
  }

  if (!meeting) {
    return <div className="py-16 text-center text-sm text-slate-500">Connecting to meeting workspace...</div>;
  }

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      {/* Top meeting header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3 shadow-sm">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold text-navy-950">{meeting.title}</h1>
            <Badge tone="navy">{meeting.meetingCode}</Badge>
            <Badge tone={rtcState === 'connected' ? 'green' : 'amber'}>
              {rtcState === 'connected' ? 'SFU Connected' : rtcState === 'connecting' ? 'Connecting...' : 'Media Offline'}
            </Badge>
          </div>
          <div className="mt-0.5 text-xs text-slate-500">
            Host: {meeting.host.fullName} ({meeting.host.userCode}) • {participants.filter((p) => p.isOnline).length}{' '}
            online
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isHostOrAdmin && (
            <Button size="sm" variant="secondary" onClick={copyInviteLink}>
              <Link2 className="h-3.5 w-3.5" />
              Invite Link
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={openDevices}>
            <Settings2 className="h-3.5 w-3.5" />
            Devices
          </Button>
          {isHostOrAdmin ? (
            <Button size="sm" variant="danger" onClick={handleEnd}>
              <PhoneOff className="h-3.5 w-3.5" />
              End Meeting
            </Button>
          ) : (
            <Button size="sm" variant="danger" onClick={handleLeave}>
              <PhoneOff className="h-3.5 w-3.5" />
              Leave
            </Button>
          )}
        </div>
      </div>

      {/* Live text broadcast banner */}
      {latestBanner && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-navy-950">
          <div>
            <span className="mr-2 rounded bg-brand-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
              Live Instruction
            </span>
            <span className="font-medium">{latestBanner.content}</span>
          </div>
          <button
            type="button"
            onClick={() => setTab('text')}
            className="shrink-0 text-xs font-semibold text-brand-700 hover:underline"
          >
            History
          </button>
        </div>
      )}

      {/* Workspace tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'room', label: 'Audio / Video', icon: VideoIcon },
          { id: 'screens', label: `Screens (${screenTiles.length})`, icon: MonitorUp },
          { id: 'files', label: 'Files', icon: FolderUp },
          { id: 'text', label: 'Live Text', icon: MessageSquareText },
          { id: 'people', label: `Participants (${participants.length})`, icon: Users },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as typeof tab)}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
              tab === item.id
                ? 'bg-navy-900 text-white shadow-sm'
                : 'bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            <item.icon className="h-4 w-4" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === 'room' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {allParticipants.length > 0 ? (
              allParticipants.map(({ p, isLocal }) => (
                <ParticipantTile
                  key={p.identity}
                  participant={p}
                  isLocal={isLocal}
                  isSpeaking={activeSpeakers.has(p.identity)}
                  quality={qualities[p.identity]}
                />
              ))
            ) : (
              <div className="col-span-full rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                {rtcState === 'offline'
                  ? 'LiveKit SFU is not running yet. Start LiveKit (see README) to enable audio, video, and screen streaming. Files, live text, and participant controls work right now.'
                  : 'Waiting for media participants...'}
              </div>
            )}
          </div>

          {/* Bottom meeting dock */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 rounded-2xl bg-navy-950 p-3 text-white shadow-lg">
            <Button variant={micOn ? 'primary' : 'secondary'} size="sm" onClick={toggleMic}>
              {micOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
              {micOn ? 'Mic On' : 'Mic Off'}
            </Button>
            <Button variant={camOn ? 'primary' : 'secondary'} size="sm" onClick={toggleCam}>
              {camOn ? <VideoIcon className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              {camOn ? 'Camera On' : 'Camera Off'}
            </Button>
            {sharingLocal ? (
              <Button variant="danger" size="sm" onClick={stopScreenShare}>
                <MonitorOff className="h-4 w-4" />
                Stop Screen Share
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                disabled={!canShareScreen}
                onClick={() => setTab('screens')}
              >
                <MonitorUp className="h-4 w-4" />
                {canShareScreen ? 'Share Screen' : 'Screen Locked'}
              </Button>
            )}
          </div>
        </div>
      )}

      {tab === 'screens' && (
        <ScreenViewerPanel
          tiles={screenTiles}
          isSharingLocal={sharingLocal}
          canShare={canShareScreen}
          canRevoke={isHostOrAdmin || isTeacher}
          quality={quality}
          onQualityChange={setQuality}
          onStartShare={startScreenShare}
          onStopShare={stopScreenShare}
          onRevokeUser={(targetUserId) =>
            socket?.emit(SOCKET_EVENTS.SCREEN_REVOKE, { meetingId: meeting.id, targetUserId })
          }
        />
      )}

      {tab === 'files' && (
        <FileSharingPanel
          meetingId={meeting.id}
          participants={participants}
          canUpload={isHostOrAdmin || isTeacher || meeting.permissions.allowStudentFileShare}
          canDeleteAll={isHostOrAdmin}
        />
      )}

      {tab === 'text' && (
        <LiveTextPanel
          meetingId={meeting.id}
          canPublish={isHostOrAdmin || isTeacher || meeting.permissions.allowStudentLiveText}
          canClear={isHostOrAdmin || isTeacher}
          onTextsChange={(list) => setLatestBanner(list[0] || null)}
        />
      )}

      {tab === 'people' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <Card title="Participants">
              <div className="divide-y divide-slate-100">
                {participants.map((p) => (
                  <div key={p.userId} className="flex flex-wrap items-center justify-between gap-2 py-3">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                        <span
                          className={`h-2 w-2 rounded-full ${p.isOnline ? 'bg-emerald-500' : 'bg-slate-300'}`}
                        />
                        {p.fullName}
                        <span className="font-mono text-xs font-normal text-slate-500">{p.userCode}</span>
                        {p.userId === meeting.host.id && <Badge tone="navy">Host</Badge>}
                      </div>
                      <div className="text-xs text-slate-500">{p.role.replace('_', ' ')}</div>
                    </div>

                    {(isHostOrAdmin || isTeacher) && p.userId !== user?.id && (
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            socket?.emit(SOCKET_EVENTS.SCREEN_REQUEST, {
                              meetingId: meeting.id,
                              targetUserId: p.userId,
                            });
                            push(`Requested screen from ${p.fullName}`, 'info');
                          }}
                        >
                          <MonitorUp className="h-3.5 w-3.5" />
                          Request Screen
                        </Button>
                        {isHostOrAdmin && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Mute participant"
                              onClick={() =>
                                socket?.emit(SOCKET_EVENTS.MUTE_PARTICIPANT, {
                                  meetingId: meeting.id,
                                  targetUserId: p.userId,
                                  muted: true,
                                })
                              }
                            >
                              <VolumeX className="h-4 w-4 text-slate-600" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Remove participant"
                              onClick={async () => {
                                await api(`/api/meetings/${meeting.id}/remove/${p.userId}`, { method: 'POST' });
                                push(`Removed ${p.fullName}`, 'info');
                              }}
                            >
                              <UserX className="h-4 w-4 text-red-600" />
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {isHostOrAdmin && (
            <Card title="Meeting Permissions" subtitle="Enforced on backend & SFU">
              <div className="space-y-2 divide-y divide-slate-100">
                <Toggle
                  checked={meeting.permissions.allowStudentMic}
                  onChange={(v) => updatePermission({ allowStudentMic: v })}
                  label="Student Microphone"
                />
                <Toggle
                  checked={meeting.permissions.allowStudentCamera}
                  onChange={(v) => updatePermission({ allowStudentCamera: v })}
                  label="Student Camera"
                />
                <Toggle
                  checked={meeting.permissions.allowStudentScreenShare}
                  onChange={(v) => updatePermission({ allowStudentScreenShare: v })}
                  label="Open Student Screen Share"
                  description="If off, students share only after your request"
                />
                <Toggle
                  checked={meeting.permissions.allowStudentFileShare}
                  onChange={(v) => updatePermission({ allowStudentFileShare: v })}
                  label="Student File Uploads"
                />
                <Toggle
                  checked={meeting.permissions.allowStudentLiveText}
                  onChange={(v) => updatePermission({ allowStudentLiveText: v })}
                  label="Student Live Text"
                />
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Incoming student screen-share request modal (explicit consent) */}
      <Modal
        open={Boolean(incomingReq)}
        title="Screen Share Permission Request"
        onClose={() => respondScreenRequest(false)}
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700">{incomingReq?.message}</p>
          <p className="text-xs text-slate-500">
            Your screen is <strong>never</strong> shared without your permission. You can stop sharing at any time.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => respondScreenRequest(false)}>
              Decline
            </Button>
            <Button onClick={() => respondScreenRequest(true)}>Accept & Share Screen</Button>
          </div>
        </div>
      </Modal>

      {/* Media device selector modal */}
      <Modal open={devicesOpen} title="Audio & Video Devices" onClose={() => setDevicesOpen(false)}>
        <div className="space-y-4">
          <Select label="Microphone" value={selectedMic} onChange={(e) => setSelectedMic(e.target.value)}>
            <option value="">System Default</option>
            {audioInputs.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `Mic ${d.deviceId.slice(0, 6)}`}
              </option>
            ))}
          </Select>
          <Select label="Camera" value={selectedCam} onChange={(e) => setSelectedCam(e.target.value)}>
            <option value="">System Default</option>
            {videoInputs.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || `Camera ${d.deviceId.slice(0, 6)}`}
              </option>
            ))}
          </Select>
          {audioOutputs.length > 0 && (
            <Select label="Speaker" value={selectedSpeaker} onChange={(e) => setSelectedSpeaker(e.target.value)}>
              <option value="">System Default</option>
              {audioOutputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Speaker ${d.deviceId.slice(0, 6)}`}
                </option>
              ))}
            </Select>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDevicesOpen(false)}>
              Cancel
            </Button>
            <Button onClick={applyDevices}>Apply Devices</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

// Lightweight hub page for sidebar shortcuts (/screens, /files, /live-text, /meetings)
export function MeetingHubPage({
  title,
  subtitle,
  actionLabel = 'Open Meeting',
}: {
  title: string;
  subtitle: string;
  actionLabel?: string;
}) {
  const navigate = useNavigate();
  const { activeMeetingId } = useAuth();
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [code, setCode] = useState('');

  useEffect(() => {
    api<{ meetings: MeetingSummary[] }>('/api/meetings')
      .then((res) => setMeetings(res.meetings.filter((m) => m.status !== 'ENDED')))
      .catch(() => {});
  }, []);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-navy-950">{title}</h1>
        <p className="text-sm text-slate-500">{subtitle}</p>
      </div>

      {activeMeetingId && (
        <Card title="Return to Active Session">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-600">You were recently connected to an active meeting.</span>
            <Button onClick={() => navigate(`/meetings/${activeMeetingId}`)}>Resume Meeting</Button>
          </div>
        </Card>
      )}

      <Card title="Join by Meeting ID">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) navigate(`/meetings/${code.trim()}`);
          }}
          className="flex flex-wrap gap-2"
        >
          <div className="flex-1 min-w-[220px]">
            <Input
              placeholder="CD-MTG-2026-0001"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
          </div>
          <Button type="submit">{actionLabel}</Button>
        </form>
      </Card>

      <Card title="Available Active Meetings">
        {meetings.length === 0 ? (
          <div className="py-6 text-center text-sm text-slate-500">No active meetings right now.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {meetings.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <div className="font-semibold text-slate-900">{m.title}</div>
                  <div className="font-mono text-xs text-slate-500">
                    {m.meetingCode} • Host: {m.host.fullName}
                  </div>
                </div>
                <Button size="sm" onClick={() => navigate(`/meetings/${m.id}`)}>
                  {actionLabel}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
