import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppSettings,
  PrimaryView,
  ToolExecutionEvent,
  UniverseShapeMode,
  VaultSnapshot,
} from './types/ipc';
import { VoiceClient, type VoicePhase } from './services/voiceClient';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { CommandPalette } from './components/CommandPalette';
import { FloatingAIOverlay } from './components/FloatingAIOverlay';
import { CustomizeDrawer } from './components/CustomizeDrawer';
import { SpatialWorkspaceView } from './views/SpatialWorkspaceView';
import { NotesView } from './views/NotesView';
import { AIHubView } from './views/AIHubView';
import { MailView } from './views/MailView';
import { CalendarView } from './views/CalendarView';
import { TodayView } from './views/TodayView';
import { InboxView } from './views/InboxView';
import { AskView } from './views/AskView';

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

export const App: React.FC = () => {
  const [snapshot, setSnapshot] = useState<VaultSnapshot | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [activeView, setActiveView] = useState<PrimaryView>('universe');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [journalDate, setJournalDate] = useState<string | undefined>(undefined);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [voicePhase, setVoicePhase] = useState<VoicePhase>('idle');
  const [transcript, setTranscript] = useState('');
  const [lastReply, setLastReply] = useState('');
  const [toolEvents, setToolEvents] = useState<ToolExecutionEvent[]>([]);

  const voiceClientRef = useRef<VoiceClient | null>(null);
  if (!voiceClientRef.current) voiceClientRef.current = new VoiceClient();
  const voiceClient = voiceClientRef.current;

  useEffect(() => {
    void window.cortex.vault.getSnapshot().then(setSnapshot);
    void window.cortex.settings.get().then(setSettings);

    const unsubVault = window.cortex.vault.onChanged((next) => setSnapshot(next));
    const unsubTools = window.cortex.ai.onToolEvent((ev) => {
      setToolEvents((prev) => {
        const idx = prev.findIndex((p) => p.callId === ev.callId);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = ev;
          return copy;
        }
        return [ev, ...prev].slice(0, 30);
      });
    });

    return () => {
      unsubVault();
      unsubTools();
    };
  }, []);

  const handleUpdateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const next = await window.cortex.settings.update(patch);
    setSettings(next);
  }, []);

  const handleRunPrompt = useCallback(
    async (prompt: string) => {
      setTranscript(prompt);
      const res = await window.cortex.ai.runPrompt(prompt, []);
      setLastReply(res.text);
      void voiceClient.speak(res.text, settings.voiceName, setVoicePhase);
    },
    [settings.voiceName, voiceClient],
  );

  const handleToggleVoice = useCallback(() => {
    if (voiceClient.isActive()) {
      voiceClient.stopListening(setVoicePhase);
      return;
    }
    void voiceClient.startListening({
      language: settings.voiceLanguage,
      onPhaseChange: setVoicePhase,
      onTranscript: (text, isFinal) => {
        setTranscript(text);
        if (isFinal && text.trim()) {
          void handleRunPrompt(text.trim());
        }
      },
      onError: (msg) => setLastReply(msg),
    });
  }, [handleRunPrompt, settings.voiceLanguage, voiceClient]);

  // Global keyboard shortcuts (Ctrl+K, Ctrl+B, Alt+1..9, Esc) + Windows Global Hotkey (Ctrl+Shift+Space)
  useEffect(() => {
    const viewOrder: PrimaryView[] = [
      'universe',
      'brain',
      'notes',
      'ai',
      'mail',
      'calendar',
      'today',
      'inbox',
      'ask',
    ];
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if (e.altKey && e.key >= '1' && e.key <= '9') {
        const targetView = viewOrder[Number(e.key) - 1];
        if (targetView) {
          e.preventDefault();
          setActiveView(targetView);
        }
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setCustomizeOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const unsubHotkey = window.cortex.voice.onGlobalHotkey(() => {
      setActiveView('ai');
      handleToggleVoice();
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubHotkey();
    };
  }, [handleToggleVoice]);

  const handleOpenNote = (noteId: string) => {
    setSelectedNoteId(noteId);
    setActiveView('notes');
  };

  const handleCreateNewNote = async () => {
    const folder = selectedFolder || 'Inbox';
    const title = `Untitled ${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}`;
    const created = await window.cortex.vault.createNote(folder, title);
    setSelectedNoteId(created.id);
    setActiveView('notes');
  };

  const handleChangeShapeMode = (shapeMode: UniverseShapeMode) => {
    void handleUpdateSettings({
      universe: {
        ...settings.universe,
        shapeMode,
      },
    });
  };

  const filteredNoteCount = selectedFolder
    ? (snapshot?.notes.filter((n) => n.folder === selectedFolder).length ?? 0)
    : (snapshot?.notes.length ?? 0);

  return (
    <div className={`astro-shell ${sidebarCollapsed ? 'is-sidebar-collapsed' : ''}`}>
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        snapshot={snapshot}
        selectedFolder={selectedFolder}
        onSelectFolder={setSelectedFolder}
        onOpenNote={handleOpenNote}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenVaultDialog={() => void window.cortex.vault.openFolderDialog()}
        onCreateNewNote={() => void handleCreateNewNote()}
        onToggleCustomize={() => setCustomizeOpen((v) => !v)}
      />

      <TopBar
        activeView={activeView}
        shapeMode={settings.universe.shapeMode}
        onChangeShapeMode={handleChangeShapeMode}
        selectedFolder={selectedFolder}
        onClearFolder={() => setSelectedFolder(null)}
        filteredCount={filteredNoteCount}
        isRecording={voicePhase === 'listening'}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        onToggleRecord={handleToggleVoice}
        onOpenVault={() => void window.cortex.vault.openFolderDialog()}
        onSeedDemo={() => void window.cortex.vault.seedDemo()}
        onToggleCustomize={() => setCustomizeOpen((v) => !v)}
      />

      <main className="astro-main">
        {(activeView === 'universe' || activeView === 'brain') && (
          <SpatialWorkspaceView
            mode={activeView}
            snapshot={snapshot}
            settings={settings.universe}
            selectedFolder={selectedFolder}
            onSelectFolder={setSelectedFolder}
            onUpdateUniverse={(patch) =>
              void handleUpdateSettings({
                universe: {
                  ...settings.universe,
                  ...patch,
                },
              })
            }
            onOpenNote={handleOpenNote}
          />
        )}

        {activeView === 'notes' && (
          <NotesView
            snapshot={snapshot}
            selectedNoteId={selectedNoteId}
            selectedFolder={selectedFolder}
            onSelectNote={setSelectedNoteId}
            onLocateInUniverse={(noteId) => {
              setSelectedNoteId(noteId);
              setActiveView('universe');
            }}
          />
        )}

        {activeView === 'ai' && (
          <AIHubView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            voiceClient={voiceClient}
            voicePhase={voicePhase}
            transcript={transcript}
            lastReply={lastReply}
            toolEvents={toolEvents}
            onToggleMic={handleToggleVoice}
            onRunPrompt={handleRunPrompt}
            onOpenNote={handleOpenNote}
            onOpenCalendar={() => setActiveView('calendar')}
          />
        )}

        {activeView === 'mail' && (
          <MailView settings={settings} onUpdateSettings={handleUpdateSettings} />
        )}

        {activeView === 'calendar' && (
          <CalendarView
            onOpenTodayJournal={(iso) => {
              setJournalDate(iso);
              setActiveView('today');
            }}
          />
        )}

        {activeView === 'today' && <TodayView initialDate={journalDate} />}

        {activeView === 'inbox' && (
          <InboxView snapshot={snapshot} onOpenNote={handleOpenNote} />
        )}

        {activeView === 'ask' && <AskView onOpenNote={handleOpenNote} />}
      </main>

      <FloatingAIOverlay
        visible={activeView !== 'ai'}
        toolEvents={toolEvents}
        lastReply={lastReply}
        isRecording={voicePhase === 'listening'}
        onToggleRecord={handleToggleVoice}
        onSendPrompt={handleRunPrompt}
        onOpenAIHub={() => setActiveView('ai')}
      />

      <CustomizeDrawer
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        snapshot={snapshot}
        onOpenVaultDialog={() => void window.cortex.vault.openFolderDialog()}
        onSeedDemo={() => void window.cortex.vault.seedDemo()}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenNote={handleOpenNote}
        onSelectView={setActiveView}
        onRunVoice={handleToggleVoice}
      />
    </div>
  );
};
