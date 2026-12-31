import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, MonitorOff, MonitorUp, ShieldAlert, Expand, Shrink } from 'lucide-react';
import {
  SCREEN_QUALITY_PRESETS,
  type ScreenQualityPreset,
  type ScreenShareEntry,
} from '@connectdesk/shared';
import type { RemoteTrackPublication, LocalTrackPublication, Track } from 'livekit-client';
import { Badge, Button, Card, Modal, Select } from '../components/ui.tsx';
import { isDesktop } from '../lib/api.ts';

export interface ActiveScreenTile {
  key: string;
  userId: string;
  label: string;
  sublabel?: string;
  track?: Track;
  publication?: RemoteTrackPublication | LocalTrackPublication;
  isLocal: boolean;
  meta?: ScreenShareEntry;
}

export function VideoTrackView({
  track,
  fit = 'contain',
  className = '',
}: {
  track?: Track;
  fit?: 'contain' | 'original';
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      className={
        fit === 'original'
          ? `max-h-none max-w-none ${className}`
          : `h-full w-full object-contain ${className}`
      }
    />
  );
}

export function ScreenViewerPanel({
  tiles,
  isSharingLocal,
  canShare,
  canRevoke,
  quality,
  onQualityChange,
  onStartShare,
  onStopShare,
  onRevokeUser,
}: {
  tiles: ActiveScreenTile[];
  isSharingLocal: boolean;
  canShare: boolean;
  canRevoke: boolean;
  quality: ScreenQualityPreset;
  onQualityChange: (q: ScreenQualityPreset) => void;
  onStartShare: (desktopSourceId?: string, sourceLabel?: string) => Promise<void>;
  onStopShare: () => Promise<void>;
  onRevokeUser: (userId: string) => void;
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fitMode, setFitMode] = useState<'contain' | 'original'>('contain');
  const [desktopPicker, setDesktopPicker] = useState<
    Array<{ id: string; name: string; thumbnailDataUrl: string }> | null
  >(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);

  const selectedTile = tiles.find((t) => t.key === selectedKey) || tiles[0] || null;

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const enterFullscreen = async (tileKey: string) => {
    setSelectedKey(tileKey);
    const el = viewerRef.current;
    if (isDesktop && window.connectDesk) {
      await window.connectDesk.setFullscreen(true);
      setIsFullscreen(true);
    } else if (el?.requestFullscreen) {
      await el.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      setIsFullscreen(true);
    }
  };

  const exitFullscreen = async () => {
    if (isDesktop && window.connectDesk) {
      await window.connectDesk.setFullscreen(false);
    }
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }
    setIsFullscreen(false);
  };

  const handleShareClick = async () => {
    if (isDesktop && window.connectDesk) {
      const sources = await window.connectDesk.getScreenSources();
      setDesktopPicker(sources);
      return;
    }
    await onStartShare();
  };

  return (
    <div className="space-y-4">
      {/* Controls bar */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="blue">{tiles.length} active screen{tiles.length === 1 ? '' : 's'}</Badge>
            <Badge tone="slate">View-only remote screens</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Screen quality"
              value={quality}
              onChange={(e) => onQualityChange(e.target.value as ScreenQualityPreset)}
              className="!py-1.5 text-xs"
            >
              {Object.entries(SCREEN_QUALITY_PRESETS).map(([key, preset]) => (
                <option key={key} value={key}>
                  {preset.label}
                </option>
              ))}
            </Select>
            {isSharingLocal ? (
              <Button variant="danger" size="sm" onClick={onStopShare}>
                <MonitorOff className="h-4 w-4" />
                Stop Sharing
              </Button>
            ) : (
              <Button size="sm" disabled={!canShare} onClick={handleShareClick}>
                <MonitorUp className="h-4 w-4" />
                {canShare ? 'Share My Screen' : 'Awaiting Host Permission'}
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Main full-screen capable viewer */}
      <div
        ref={viewerRef}
        className={`relative overflow-hidden rounded-xl border border-slate-800 bg-slate-950 ${
          isFullscreen ? 'fixed inset-0 z-[100] rounded-none border-0' : 'min-h-[380px] aspect-video max-h-[68vh] w-full'
        }`}
      >
        {selectedTile?.track ? (
          <div className={`flex h-full w-full items-center justify-center ${fitMode === 'original' ? 'overflow-auto' : 'overflow-hidden'}`}>
            <VideoTrackView track={selectedTile.track} fit={fitMode} />
          </div>
        ) : (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 px-6 text-center text-slate-400">
            <MonitorUp className="h-10 w-10 text-slate-600" />
            <p className="text-sm font-medium text-slate-300">No screen is currently being shared</p>
            <p className="max-w-sm text-xs">
              Click <strong>Share My Screen</strong> to broadcast your display or request a student screen from the
              participants panel.
            </p>
          </div>
        )}

        {/* Minimal floating viewer bar */}
        {selectedTile && (
          <div className="absolute left-3 right-3 top-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 rounded-lg bg-slate-950/75 px-3 py-1.5 text-xs text-white backdrop-blur">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <span className="font-semibold">{selectedTile.label}</span>
              {selectedTile.sublabel && <span className="text-slate-300">{selectedTile.sublabel}</span>}
              <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px]">View Only</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFitMode((m) => (m === 'contain' ? 'original' : 'contain'))}
                className="flex items-center gap-1 rounded-lg bg-slate-950/75 px-2.5 py-1.5 text-xs font-medium text-white backdrop-blur hover:bg-slate-800"
              >
                {fitMode === 'contain' ? <Expand className="h-3.5 w-3.5" /> : <Shrink className="h-3.5 w-3.5" />}
                {fitMode === 'contain' ? 'Original Size' : 'Fit to Screen'}
              </button>
              {canRevoke && !selectedTile.isLocal && (
                <button
                  type="button"
                  onClick={() => onRevokeUser(selectedTile.userId)}
                  className="flex items-center gap-1 rounded-lg bg-red-600/90 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Stop Stream
                </button>
              )}
              {isFullscreen ? (
                <button
                  type="button"
                  onClick={exitFullscreen}
                  className="flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  Exit Full Screen
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => enterFullscreen(selectedTile.key)}
                  className="flex items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  Full Screen
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Multi-PC thumbnails */}
      {tiles.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tiles.map((tile) => {
            const active = selectedTile?.key === tile.key;
            return (
              <div
                key={tile.key}
                onClick={() => setSelectedKey(tile.key)}
                className={`cursor-pointer overflow-hidden rounded-xl border bg-slate-950 transition ${
                  active ? 'border-brand-600 ring-2 ring-brand-600/20' : 'border-slate-200 hover:border-slate-400'
                }`}
              >
                <div className="relative aspect-video bg-slate-900">
                  {tile.track && <VideoTrackView track={tile.track} />}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      enterFullscreen(tile.key);
                    }}
                    className="absolute bottom-2 right-2 rounded-md bg-slate-950/80 p-1.5 text-white hover:bg-brand-600"
                    title="Open Full-Screen Viewer"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between bg-white px-3 py-2 text-xs">
                  <div className="truncate">
                    <span className="font-semibold text-slate-900">{tile.label}</span>
                    {tile.isLocal && <span className="ml-1.5 text-brand-600">(You)</span>}
                  </div>
                  <span className="flex items-center gap-1 text-emerald-600">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Live
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Electron desktop screen picker (explicit user consent) */}
      <Modal
        open={Boolean(desktopPicker)}
        title="Choose Screen or Window to Share"
        onClose={() => setDesktopPicker(null)}
        maxWidth="max-w-3xl"
      >
        <p className="mb-4 text-xs text-slate-500">
          Select the screen or window you want to share. You can stop sharing at any time.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {desktopPicker?.map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={async () => {
                setDesktopPicker(null);
                await onStartShare(src.id, src.name);
              }}
              className="overflow-hidden rounded-xl border border-slate-200 text-left transition hover:border-brand-600 hover:ring-2 hover:ring-brand-600/20"
            >
              <img src={src.thumbnailDataUrl} alt={src.name} className="aspect-video w-full bg-slate-900 object-cover" />
              <div className="truncate px-3 py-2 text-xs font-medium text-slate-800">{src.name}</div>
            </button>
          ))}
        </div>
      </Modal>
    </div>
  );
}
