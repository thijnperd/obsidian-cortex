import { contextBridge, ipcRenderer } from 'electron';
import type {
  AgentChatMessage,
  AppSettings,
  CalendarEventItem,
  CortexBridgeAPI,
  DownloadProgressEvent,
  JournalEntry,
  OptionalDownloadId,
  ToolExecutionEvent,
  VaultSnapshot,
} from '../src/types/ipc';

const api: CortexBridgeAPI = {
  vault: {
    getSnapshot: () => ipcRenderer.invoke('vault:get-snapshot'),
    openFolderDialog: () => ipcRenderer.invoke('vault:open-folder-dialog'),
    openPath: (vaultPath: string) => ipcRenderer.invoke('vault:open-path', vaultPath),
    seedDemo: () => ipcRenderer.invoke('vault:seed-demo'),
    readNote: (noteId: string) => ipcRenderer.invoke('vault:read-note', noteId),
    saveNote: (noteId: string, content: string) => ipcRenderer.invoke('vault:save-note', noteId, content),
    createNote: (folder: string, title: string, body?: string, frontmatter?: Record<string, unknown>) =>
      ipcRenderer.invoke('vault:create-note', folder, title, body, frontmatter),
    moveNote: (noteId: string, targetFolder: string) =>
      ipcRenderer.invoke('vault:move-note', noteId, targetFolder),
    revealNote: (noteId: string) => ipcRenderer.invoke('vault:reveal-note', noteId),
    togglePin: (noteId: string, pinned: boolean) => ipcRenderer.invoke('vault:toggle-pin', noteId, pinned),
    onChanged: (cb: (snapshot: VaultSnapshot) => void) => {
      const listener = (_ev: Electron.IpcRendererEvent, snapshot: VaultSnapshot) => cb(snapshot);
      ipcRenderer.on('vault:changed', listener);
      return () => ipcRenderer.removeListener('vault:changed', listener);
    },
  },
  search: {
    query: (text: string, limit?: number) => ipcRenderer.invoke('search:query', text, limit),
    reindexEmbeddings: () => ipcRenderer.invoke('search:reindex-embeddings'),
  },
  ai: {
    runPrompt: (prompt: string, history?: AgentChatMessage[]) =>
      ipcRenderer.invoke('ai:run-prompt', prompt, history),
    listMemory: () => ipcRenderer.invoke('ai:list-memory'),
    upsertMemory: (key: string, content: string, category?: string) =>
      ipcRenderer.invoke('ai:upsert-memory', key, content, category),
    deleteMemory: (id: string) => ipcRenderer.invoke('ai:delete-memory', id),
    getActivityStats: () => ipcRenderer.invoke('ai:get-activity-stats'),
    onToolEvent: (cb: (ev: ToolExecutionEvent) => void) => {
      const listener = (_ev: Electron.IpcRendererEvent, ev: ToolExecutionEvent) => cb(ev);
      ipcRenderer.on('ai:tool-event', listener);
      return () => ipcRenderer.removeListener('ai:tool-event', listener);
    },
  },
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list'),
    start: (id: OptionalDownloadId) => ipcRenderer.invoke('downloads:start', id),
    cancel: (id: OptionalDownloadId) => ipcRenderer.invoke('downloads:cancel', id),
    remove: (id: OptionalDownloadId) => ipcRenderer.invoke('downloads:remove', id),
    openOllamaPage: () => ipcRenderer.invoke('downloads:open-ollama-page'),
    onProgress: (cb: (ev: DownloadProgressEvent) => void) => {
      const listener = (_ev: Electron.IpcRendererEvent, ev: DownloadProgressEvent) => cb(ev);
      ipcRenderer.on('downloads:progress', listener);
      return () => ipcRenderer.removeListener('downloads:progress', listener);
    },
  },
  integrations: {
    getWeather: (cityOverride?: string) => ipcRenderer.invoke('integrations:get-weather', cityOverride),
    getMedia: () => ipcRenderer.invoke('integrations:get-media'),
    controlMedia: (action: 'play-pause' | 'next' | 'previous') =>
      ipcRenderer.invoke('integrations:control-media', action),
    getMail: () => ipcRenderer.invoke('integrations:get-mail'),
    sendMail: (to: string, subject: string, text: string) =>
      ipcRenderer.invoke('integrations:send-mail', to, subject, text),
  },
  calendar: {
    listEvents: () => ipcRenderer.invoke('calendar:list-events'),
    saveEvent: (ev: CalendarEventItem) => ipcRenderer.invoke('calendar:save-event', ev),
    deleteEvent: (id: string) => ipcRenderer.invoke('calendar:delete-event', id),
    importIcsDialog: () => ipcRenderer.invoke('calendar:import-ics'),
    exportIcsDialog: () => ipcRenderer.invoke('calendar:export-ics'),
    syncCaldav: () => ipcRenderer.invoke('calendar:sync-caldav'),
  },
  journal: {
    getEntry: (date: string) => ipcRenderer.invoke('journal:get-entry', date),
    saveEntry: (entry: JournalEntry) => ipcRenderer.invoke('journal:save-entry', entry),
    getAnalytics: () => ipcRenderer.invoke('journal:get-analytics'),
  },
  voice: {
    getCapabilities: () => ipcRenderer.invoke('voice:get-capabilities'),
    transcribeLocalWav: (wavBytes: ArrayBuffer) =>
      ipcRenderer.invoke('voice:transcribe-local', wavBytes),
    synthesizeLocalTts: (text: string) => ipcRenderer.invoke('voice:synthesize-local', text),
    onGlobalHotkey: (cb: () => void) => {
      const listener = () => cb();
      ipcRenderer.on('voice:hotkey', listener);
      return () => ipcRenderer.removeListener('voice:hotkey', listener);
    },
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch: Partial<AppSettings>) => ipcRenderer.invoke('settings:update', patch),
  },
};

contextBridge.exposeInMainWorld('cortex', api);
