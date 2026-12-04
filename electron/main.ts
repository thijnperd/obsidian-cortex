import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  shell,
  Tray,
} from 'electron';
import type {
  AgentChatMessage,
  AppSettings,
  CalendarEventItem,
  JournalEntry,
  OptionalDownloadId,
  VaultSnapshot,
} from '../src/types/ipc';
import { CortexDatabase } from './db/database';
import { seedDemoVault, VaultEngine } from './vault/vaultEngine';
import { computeJournalAnalytics, getJournalEntry, saveJournalEntry } from './vault/journal';
import { fetchOpenMeteoWeather } from './integrations/weather';
import { controlWindowsMedia, getWindowsMediaState } from './integrations/smtc';
import { fetchMailInbox, sendMailMessage } from './integrations/mail';
import { exportIcsEvents, parseIcsEvents, seedDefaultEventsIfEmpty } from './integrations/calendar';
import { ModelDownloader } from './integrations/modelDownloader';
import { VoiceEngine } from './voice/voiceEngine';
import { AgentEngine, embedWithOllama } from './ai/agentEngine';

const DEFAULT_SETTINGS: AppSettings = {
  aiProvider: 'local-router',
  aiModel: 'qwen2.5:3b',
  reasoningEffort: 'low',
  anthropicKey: '',
  openaiKey: '',
  openrouterKey: '',
  ollamaUrl: 'http://127.0.0.1:11434',
  voiceName: 'Zoey',
  voiceLanguage: 'English',
  weatherCity: 'Amsterdam',
  weatherLat: 52.3676,
  weatherLon: 4.9041,
  imapHost: '',
  imapPort: 993,
  imapUser: '',
  imapPass: '',
  smtpHost: '',
  smtpPort: 587,
  caldavUrl: '',
  universe: {
    shapeMode: 'galaxy',
    starStyle: 'glow',
    brainStyle: 'shell',
    showNebula: true,
    movements: 0.45,
    mountains: 0.65,
    routeOpacity: 0.42,
    routeHeight: 0.42,
    particleSize: 1.15,
    bloomIntensity: 0.82,
  },
};

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;

let db: CortexDatabase;
let vault: VaultEngine;
let downloader: ModelDownloader;
let voiceEngine: VoiceEngine;
let agentEngine: AgentEngine;

function getAppRoot(): string {
  // dist-electron/main.cjs -> parent is project root
  return path.resolve(__dirname, '..');
}

function resolveAssetIcon(filename: string): string {
  return path.join(getAppRoot(), 'assets', 'icons', filename);
}

function loadSettings(): AppSettings {
  const stored = db.getSetting<Partial<AppSettings>>('app_settings', {});
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    universe: {
      ...DEFAULT_SETTINGS.universe,
      ...(stored.universe ?? {}),
    },
  };
}

function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const current = loadSettings();
  const next: AppSettings = {
    ...current,
    ...patch,
    universe: {
      ...current.universe,
      ...(patch.universe ?? {}),
    },
  };
  db.setSetting('app_settings', next);
  downloader.setOllamaUrl(next.ollamaUrl);
  return next;
}

function openVaultAndSync(vaultPath: string): VaultSnapshot {
  const pinned = db.getPinnedIds(vaultPath);
  vault.setPinnedIds(pinned);
  vault.setHasSqliteVec(db.hasSqliteVec);
  const snapshot = vault.openVault(vaultPath);
  db.syncVault(vaultPath, vault.getAllNoteDetails(), snapshot.edges);
  db.setSetting('last_vault_path', vaultPath);

  vault.startWatcher((updatedSnapshot) => {
    db.syncVault(vaultPath, vault.getAllNoteDetails(), updatedSnapshot.edges);
    mainWindow?.webContents.send('vault:changed', updatedSnapshot);
  });

  return snapshot;
}

function createWindow(smokeTest = false): BrowserWindow {
  const iconPath = resolveAssetIcon('cortex-256.png');
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    show: !smokeTest,
    backgroundColor: '#09090B',
    title: 'Astrocortex',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#09090B',
      symbolColor: '#E4E4E7',
      height: 40,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(getAppRoot(), 'dist-app', 'index.html'));
  }

  win.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      win.hide();
    }
  });

  return win;
}

function createTray(): void {
  const icoPath = resolveAssetIcon('cortex.ico');
  const pngPath = resolveAssetIcon('cortex-32.png');
  const chosen = fs.existsSync(icoPath) ? icoPath : pngPath;
  if (!fs.existsSync(chosen)) return;

  const image = nativeImage.createFromPath(chosen);
  tray = new Tray(image);
  tray.setToolTip('Astrocortex — Knowledge & Voice AI');

  const menu = Menu.buildFromTemplate([
    {
      label: 'Open Astrocortex',
      click: () => {
        if (!mainWindow) return;
        mainWindow.show();
        mainWindow.focus();
      },
    },
    {
      label: 'Voice Capture (Ctrl+Shift+Space)',
      click: () => {
        if (!mainWindow) return;
        mainWindow.show();
        mainWindow.focus();
        mainWindow.webContents.send('voice:hotkey');
      },
    },
    {
      label: 'Open Vault Folder…',
      click: async () => {
        if (!mainWindow) return;
        const result = await dialog.showOpenDialog(mainWindow, {
          properties: ['openDirectory'],
          title: 'Select Obsidian Vault Folder',
        });
        const folder = result.filePaths[0];
        if (folder) {
          const snap = openVaultAndSync(folder);
          mainWindow.webContents.send('vault:changed', snap);
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Quit Astrocortex',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', () => {
    if (!mainWindow) return;
    mainWindow.show();
    mainWindow.focus();
  });
}

function registerIpc(): void {
  // Vault
  ipcMain.handle('vault:get-snapshot', () => {
    return vault.getSnapshot();
  });

  ipcMain.handle('vault:open-folder-dialog', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
      title: 'Open Obsidian Vault Folder',
    });
    const folder = res.filePaths[0];
    if (!folder) return null;
    return openVaultAndSync(folder);
  });

  ipcMain.handle('vault:open-path', (_ev, vaultPath: string) => {
    return openVaultAndSync(vaultPath);
  });

  ipcMain.handle('vault:seed-demo', () => {
    const demoDir = path.join(app.getPath('userData'), 'demo-vault');
    seedDemoVault(demoDir);
    return openVaultAndSync(demoDir);
  });

  ipcMain.handle('vault:read-note', (_ev, noteId: string) => {
    return vault.readNote(noteId);
  });

  ipcMain.handle('vault:save-note', (_ev, noteId: string, content: string) => {
    const updated = vault.writeNote(noteId, content);
    const snap = vault.getSnapshot();
    if (snap) {
      db.syncVault(snap.vaultPath, vault.getAllNoteDetails(), snap.edges);
      mainWindow?.webContents.send('vault:changed', snap);
    }
    return updated;
  });

  ipcMain.handle(
    'vault:create-note',
    (_ev, folder: string, title: string, body?: string, frontmatter?: Record<string, unknown>) => {
      const created = vault.createNote(folder, title, body, frontmatter);
      const snap = vault.getSnapshot();
      if (snap) {
        db.syncVault(snap.vaultPath, vault.getAllNoteDetails(), snap.edges);
        mainWindow?.webContents.send('vault:changed', snap);
      }
      return created;
    },
  );

  ipcMain.handle('vault:move-note', (_ev, noteId: string, targetFolder: string) => {
    const moved = vault.moveNote(noteId, targetFolder);
    const snap = vault.getSnapshot();
    if (snap) {
      db.syncVault(snap.vaultPath, vault.getAllNoteDetails(), snap.edges);
      mainWindow?.webContents.send('vault:changed', snap);
    }
    return moved;
  });

  ipcMain.handle('vault:reveal-note', (_ev, noteId: string) => {
    const abs = vault.resolveNoteFilePath(noteId);
    shell.showItemInFolder(abs);
  });

  ipcMain.handle('vault:toggle-pin', (_ev, noteId: string, pinned: boolean) => {
    const root = vault.getVaultRoot();
    if (!root) return [];
    const nextPinned = db.setPinned(root, noteId, pinned);
    vault.setPinnedIds(nextPinned);
    const snap = vault.getSnapshot();
    if (snap) mainWindow?.webContents.send('vault:changed', snap);
    return nextPinned;
  });

  // Search
  ipcMain.handle('search:query', async (_ev, text: string, limit = 20) => {
    const root = vault.getVaultRoot();
    if (!root) return [];
    const settings = loadSettings();
    let queryVec: Float32Array | undefined;
    if (settings.aiProvider === 'ollama') {
      const vec = await embedWithOllama(text, settings.ollamaUrl, 'nomic-embed-text');
      if (vec) queryVec = vec;
    }
    return db.hybridSearch(root, text, queryVec, limit);
  });

  ipcMain.handle('search:reindex-embeddings', async () => {
    const root = vault.getVaultRoot();
    if (!root) return { embedded: 0, message: 'No vault open.' };
    const settings = loadSettings();
    const notes = vault.getAllNoteDetails();
    let embedded = 0;
    for (const note of notes) {
      const vec = await embedWithOllama(`${note.title}\n${note.rawBody}`, settings.ollamaUrl, 'nomic-embed-text');
      if (!vec) {
        return {
          embedded,
          message:
            embedded > 0
              ? `Embedded ${embedded} notes before Ollama became unavailable.`
              : 'Ollama nomic-embed-text is not running. Download it optionally in Connections or use FTS5 search.',
        };
      }
      db.upsertEmbedding(root, note.id, 'nomic-embed-text', vec);
      embedded += 1;
    }
    return { embedded, message: `Indexed ${embedded} vector embeddings via nomic-embed-text.` };
  });

  // AI & Memory
  ipcMain.handle('ai:run-prompt', async (_ev, prompt: string, history?: AgentChatMessage[]) => {
    const settings = loadSettings();
    return agentEngine.runPrompt(prompt, settings, history ?? []);
  });

  ipcMain.handle('ai:list-memory', () => db.listMemory());
  ipcMain.handle('ai:upsert-memory', (_ev, key: string, content: string, category?: string) =>
    db.upsertMemory(key, content, category),
  );
  ipcMain.handle('ai:delete-memory', (_ev, id: string) => db.deleteMemory(id));
  ipcMain.handle('ai:get-activity-stats', () => db.getActivityStats());

  // Optional Downloads (Strict Opt-In Only!)
  ipcMain.handle('downloads:list', () => downloader.list());
  ipcMain.handle('downloads:start', (_ev, id: OptionalDownloadId) => downloader.start(id));
  ipcMain.handle('downloads:cancel', (_ev, id: OptionalDownloadId) => downloader.cancel(id));
  ipcMain.handle('downloads:remove', (_ev, id: OptionalDownloadId) => downloader.remove(id));
  ipcMain.handle('downloads:open-ollama-page', () => shell.openExternal('https://ollama.com/download/windows'));

  // Integrations
  ipcMain.handle('integrations:get-weather', (_ev, cityOverride?: string) => {
    const s = loadSettings();
    return fetchOpenMeteoWeather(cityOverride || s.weatherCity, s.weatherLat, s.weatherLon);
  });
  ipcMain.handle('integrations:get-media', () => getWindowsMediaState());
  ipcMain.handle('integrations:control-media', (_ev, action: 'play-pause' | 'next' | 'previous') =>
    controlWindowsMedia(action),
  );
  ipcMain.handle('integrations:get-mail', () => fetchMailInbox(loadSettings()));
  ipcMain.handle('integrations:send-mail', (_ev, to: string, subject: string, text: string) =>
    sendMailMessage(loadSettings(), to, subject, text),
  );

  // Calendar
  ipcMain.handle('calendar:list-events', () => db.listCalendarEvents());
  ipcMain.handle('calendar:save-event', (_ev, ev: CalendarEventItem) => db.saveCalendarEvent(ev));
  ipcMain.handle('calendar:delete-event', (_ev, id: string) => db.deleteCalendarEvent(id));
  ipcMain.handle('calendar:import-ics', async () => {
    if (!mainWindow) return { imported: 0, events: db.listCalendarEvents() };
    const res = await dialog.showOpenDialog(mainWindow, {
      filters: [{ name: 'iCalendar', extensions: ['ics'] }],
      properties: ['openFile'],
    });
    const file = res.filePaths[0];
    if (!file) return { imported: 0, events: db.listCalendarEvents() };
    const text = fs.readFileSync(file, 'utf8');
    const parsed = parseIcsEvents(text, 'ics');
    for (const ev of parsed) db.saveCalendarEvent(ev);
    return { imported: parsed.length, events: db.listCalendarEvents() };
  });
  ipcMain.handle('calendar:export-ics', async () => {
    const events = db.listCalendarEvents();
    if (!mainWindow) return { exported: 0 };
    const res = await dialog.showSaveDialog(mainWindow, {
      defaultPath: 'astrocortex-calendar.ics',
      filters: [{ name: 'iCalendar', extensions: ['ics'] }],
    });
    if (!res.filePath) return { exported: 0 };
    fs.writeFileSync(res.filePath, exportIcsEvents(events), 'utf8');
    return { exported: events.length, path: res.filePath };
  });
  ipcMain.handle('calendar:sync-caldav', async () => {
    const s = loadSettings();
    if (!s.caldavUrl) {
      return { synced: 0, events: db.listCalendarEvents(), error: 'No CalDAV / .ics URL configured.' };
    }
    try {
      const res = await fetch(s.caldavUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const parsed = parseIcsEvents(text, 'caldav');
      for (const ev of parsed) db.saveCalendarEvent(ev);
      return { synced: parsed.length, events: db.listCalendarEvents() };
    } catch (err) {
      return {
        synced: 0,
        events: db.listCalendarEvents(),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // Journal
  ipcMain.handle('journal:get-entry', (_ev, date: string) => getJournalEntry(vault, date));
  ipcMain.handle('journal:save-entry', (_ev, entry: JournalEntry) => {
    const saved = saveJournalEntry(vault, entry);
    const snap = vault.getSnapshot();
    if (snap) {
      db.syncVault(snap.vaultPath, vault.getAllNoteDetails(), snap.edges);
      mainWindow?.webContents.send('vault:changed', snap);
    }
    return saved;
  });
  ipcMain.handle('journal:get-analytics', () => computeJournalAnalytics(vault));

  // Voice
  ipcMain.handle('voice:get-capabilities', () => voiceEngine.getCapabilities());
  ipcMain.handle('voice:transcribe-local', (_ev, wavBytes: ArrayBuffer) =>
    voiceEngine.transcribeLocalWav(wavBytes),
  );
  ipcMain.handle('voice:synthesize-local', (_ev, text: string) =>
    voiceEngine.synthesizeLocalTts(text),
  );

  // Settings
  ipcMain.handle('settings:get', () => loadSettings());
  ipcMain.handle('settings:update', (_ev, patch: Partial<AppSettings>) => saveSettings(patch));
}

app.whenReady().then(() => {
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });

  db = new CortexDatabase(path.join(userData, 'cortex.db'));
  vault = new VaultEngine();
  const initialSettings = loadSettings();
  downloader = new ModelDownloader(userData, initialSettings.ollamaUrl);
  voiceEngine = new VoiceEngine(downloader);
  agentEngine = new AgentEngine(db, vault);

  downloader.onProgress((ev) => {
    mainWindow?.webContents.send('downloads:progress', ev);
  });
  agentEngine.onToolEvent((ev) => {
    mainWindow?.webContents.send('ai:tool-event', ev);
  });

  // Seed default calendar events if empty
  for (const seedEv of seedDefaultEventsIfEmpty(db.listCalendarEvents())) {
    db.saveCalendarEvent(seedEv);
  }

  // Open last vault or seed a rich Obsidian demo vault automatically
  const lastVault = db.getSetting<string>('last_vault_path', '');
  if (lastVault && fs.existsSync(lastVault)) {
    openVaultAndSync(lastVault);
  } else {
    const demoDir = path.join(userData, 'demo-vault');
    seedDemoVault(demoDir);
    openVaultAndSync(demoDir);
  }

  const smokeTest = process.argv.includes('--smoke-test');
  registerIpc();
  mainWindow = createWindow(smokeTest);
  if (!smokeTest) createTray();

  if (smokeTest) {
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 600));
        const info = await mainWindow!.webContents.executeJavaScript(`({
          hasBridge: Boolean(window.cortex),
          rootHtmlLen: document.getElementById('root')?.innerHTML.length ?? 0,
          title: document.title
        })`);
        console.log('SMOKE_OK', JSON.stringify({ ...info, hasSqliteVec: db.hasSqliteVec, notes: vault.getSnapshot()?.notes.length ?? 0 }));
        isQuitting = true;
        app.quit();
      } catch (err) {
        console.error('SMOKE_FAIL', err);
        process.exit(1);
      }
    });
  }

  globalShortcut.register('CommandOrControl+Shift+Space', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send('voice:hotkey');
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  globalShortcut.unregisterAll();
  vault?.stopWatcher();
  db?.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !tray) {
    app.quit();
  }
});
