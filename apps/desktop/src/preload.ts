import { contextBridge, ipcRenderer } from 'electron';

// Strictly scoped, typed bridge — no raw Node or unrestricted OS APIs exposed to renderer
contextBridge.exposeInMainWorld('connectDesk', {
  isDesktop: true,
  getServerUrl: (): Promise<string> => ipcRenderer.invoke('cd:get-server-url'),
  setServerUrl: (url: string): Promise<void> => ipcRenderer.invoke('cd:set-server-url', url),
  getScreenSources: (): Promise<Array<{ id: string; name: string; thumbnailDataUrl: string }>> =>
    ipcRenderer.invoke('cd:get-screen-sources'),
  setFullscreen: (enabled: boolean): Promise<boolean> => ipcRenderer.invoke('cd:set-fullscreen', enabled),
  notify: (title: string, body: string): Promise<void> => ipcRenderer.invoke('cd:notify', title, body),
  getRefreshToken: (): Promise<string | null> => ipcRenderer.invoke('cd:get-refresh-token'),
  setRefreshToken: (token: string | null): Promise<void> => ipcRenderer.invoke('cd:set-refresh-token', token),
});
