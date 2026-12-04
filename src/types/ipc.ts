export type PrimaryView =
  | 'universe'
  | 'brain'
  | 'notes'
  | 'ai'
  | 'mail'
  | 'calendar'
  | 'today'
  | 'inbox'
  | 'ask';

export type UniverseShapeMode =
  | 'galaxy'
  | 'planet'
  | 'time-spiral'
  | 'writing-city'
  | 'tree'
  | 'mountains'
  | 'orbits'
  | 'morning-star'
  | 'network-ring'
  | 'celtic'
  | 'near-rings';

export type StarStyle = 'glow' | 'anime' | 'dots';
export type BrainRenderStyle = 'shell' | 'notes' | 'force';

export interface UniverseSettings {
  shapeMode: UniverseShapeMode;
  starStyle: StarStyle;
  brainStyle: BrainRenderStyle;
  showNebula: boolean;
  movements: number;
  mountains: number;
  routeOpacity: number;
  routeHeight: number;
  particleSize: number;
  bloomIntensity: number;
}

export interface VaultNoteSummary {
  id: string;
  title: string;
  folder: string;
  tags: string[];
  wikilinks: string[];
  headings: string[];
  excerpt: string;
  wordCount: number;
  createdAt: number;
  modifiedAt: number;
  hash: string;
  pinned?: boolean;
  frontmatter: Record<string, unknown>;
}

export interface VaultNoteDetail extends VaultNoteSummary {
  content: string;
  rawBody: string;
  backlinks: string[];
}

export interface VaultEdge {
  source: string;
  target: string;
  weight: number;
}

export interface VaultFolderInfo {
  name: string;
  count: number;
  color: string;
}

export interface VaultSnapshot {
  vaultPath: string;
  vaultName: string;
  notes: VaultNoteSummary[];
  edges: VaultEdge[];
  folders: VaultFolderInfo[];
  pinnedIds: string[];
  totalWords: number;
  hasSqliteVec: boolean;
}

export interface SearchHit {
  id: string;
  title: string;
  folder: string;
  excerpt: string;
  score: number;
  matchType: 'fts' | 'vector' | 'hybrid';
}

export interface AgentMemoryEntry {
  id: string;
  key: string;
  content: string;
  category: string;
  updatedAt: number;
}

export type ToolArcKey =
  | 'calendar'
  | 'weather'
  | 'mail'
  | 'music'
  | 'notes'
  | 'tasks'
  | 'search'
  | 'memory'
  | 'system';

export interface ToolExecutionEvent {
  runId: string;
  callId: string;
  tool: ToolArcKey;
  label: string;
  status: 'running' | 'done' | 'error';
  durationMs: number;
  timestamp: number;
  widgetType?: 'calendar' | 'weather' | 'mail' | 'music' | 'notes';
  widgetData?: unknown;
  summary?: string;
}

export interface ActivityStats {
  totalToday: number;
  hourlyBuckets: number[]; // 24 entries (0..23)
  recent: Array<{
    id: string;
    tool: ToolArcKey;
    label: string;
    status: string;
    durationMs: number;
    summary: string;
    timestamp: number;
  }>;
}

export interface WeatherForecastDay {
  date: string;
  tempMax: number;
  tempMin: number;
  precipProb: number;
  code: number;
  label: string;
}

export interface WeatherData {
  city: string;
  temperatureC: number;
  apparentC: number;
  humidity: number;
  windKmh: number;
  condition: string;
  precipAlert: string | null;
  forecast: WeatherForecastDay[];
  updatedAt: number;
}

export interface SmtcMediaState {
  available: boolean;
  title: string;
  artist: string;
  album: string;
  status: 'Playing' | 'Paused' | 'Stopped' | 'Closed';
  positionSec: number;
  durationSec: number;
}

export interface MailMessageSummary {
  uid: number;
  subject: string;
  from: string;
  date: string;
  seen: boolean;
  snippet: string;
  bodyText?: string;
}

export interface MailInboxState {
  configured: boolean;
  unreadCount: number;
  messages: MailMessageSummary[];
  error?: string;
}

export interface CalendarEventItem {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  color: string;
  location?: string;
  description?: string;
  source?: 'local' | 'ics' | 'caldav';
}

export interface JournalEntry {
  date: string; // YYYY-MM-DD
  noteId: string;
  mood: number; // 0..100
  feelings: string[];
  impacts: string[];
  morningText: string;
  eveningText: string;
  quote: string;
}

export interface JournalAnalytics {
  currentStreak: number;
  longestStreak: number;
  last30Days: Array<{ date: string; mood: number | null }>;
  mostFelt: Array<{ feeling: string; count: number }>;
}

export type AIProviderMode = 'local-router' | 'ollama' | 'anthropic' | 'openai' | 'openrouter';

export interface AppSettings {
  aiProvider: AIProviderMode;
  aiModel: string;
  reasoningEffort: 'low' | 'medium' | 'high';
  anthropicKey: string;
  openaiKey: string;
  openrouterKey: string;
  ollamaUrl: string;
  voiceName: string;
  voiceLanguage: string;
  weatherCity: string;
  weatherLat: number;
  weatherLon: number;
  imapHost: string;
  imapPort: number;
  imapUser: string;
  imapPass: string;
  smtpHost: string;
  smtpPort: number;
  caldavUrl: string;
  universe: UniverseSettings;
}

export type OptionalDownloadId =
  | 'ollama-qwen'
  | 'ollama-embed'
  | 'whisper-cpp'
  | 'piper-tts'
  | 'kokoro-tts';

export interface OptionalDownloadItem {
  id: OptionalDownloadId;
  category: 'ai' | 'stt' | 'tts';
  name: string;
  description: string;
  sizeLabel: string;
  installed: boolean;
  downloading: boolean;
  progress: number; // 0..100
  statusText: string;
  localPath?: string;
  requiresOllama?: boolean;
}

export interface DownloadProgressEvent {
  id: OptionalDownloadId;
  progress: number;
  downloading: boolean;
  installed: boolean;
  statusText: string;
}

export interface AgentChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentResponse {
  runId: string;
  text: string;
  toolCalls: ToolExecutionEvent[];
  citedNoteIds: string[];
}

export interface CortexBridgeAPI {
  vault: {
    getSnapshot(): Promise<VaultSnapshot | null>;
    openFolderDialog(): Promise<VaultSnapshot | null>;
    openPath(vaultPath: string): Promise<VaultSnapshot>;
    seedDemo(): Promise<VaultSnapshot>;
    readNote(noteId: string): Promise<VaultNoteDetail>;
    saveNote(noteId: string, content: string): Promise<VaultNoteDetail>;
    createNote(folder: string, title: string, body?: string, frontmatter?: Record<string, unknown>): Promise<VaultNoteDetail>;
    moveNote(noteId: string, targetFolder: string): Promise<VaultNoteDetail>;
    revealNote(noteId: string): Promise<void>;
    togglePin(noteId: string, pinned: boolean): Promise<string[]>;
    onChanged(cb: (snapshot: VaultSnapshot) => void): () => void;
  };
  search: {
    query(text: string, limit?: number): Promise<SearchHit[]>;
    reindexEmbeddings(): Promise<{ embedded: number; message: string }>;
  };
  ai: {
    runPrompt(prompt: string, history?: AgentChatMessage[]): Promise<AgentResponse>;
    listMemory(): Promise<AgentMemoryEntry[]>;
    upsertMemory(key: string, content: string, category?: string): Promise<AgentMemoryEntry>;
    deleteMemory(id: string): Promise<void>;
    getActivityStats(): Promise<ActivityStats>;
    onToolEvent(cb: (ev: ToolExecutionEvent) => void): () => void;
  };
  downloads: {
    list(): Promise<OptionalDownloadItem[]>;
    start(id: OptionalDownloadId): Promise<OptionalDownloadItem>;
    cancel(id: OptionalDownloadId): Promise<OptionalDownloadItem>;
    remove(id: OptionalDownloadId): Promise<OptionalDownloadItem>;
    openOllamaPage(): Promise<void>;
    onProgress(cb: (ev: DownloadProgressEvent) => void): () => void;
  };
  integrations: {
    getWeather(cityOverride?: string): Promise<WeatherData>;
    getMedia(): Promise<SmtcMediaState>;
    controlMedia(action: 'play-pause' | 'next' | 'previous'): Promise<SmtcMediaState>;
    getMail(): Promise<MailInboxState>;
    sendMail(to: string, subject: string, text: string): Promise<{ ok: boolean; error?: string }>;
  };
  calendar: {
    listEvents(): Promise<CalendarEventItem[]>;
    saveEvent(ev: CalendarEventItem): Promise<CalendarEventItem[]>;
    deleteEvent(id: string): Promise<CalendarEventItem[]>;
    importIcsDialog(): Promise<{ imported: number; events: CalendarEventItem[] }>;
    exportIcsDialog(): Promise<{ exported: number; path?: string }>;
    syncCaldav(): Promise<{ synced: number; events: CalendarEventItem[]; error?: string }>;
  };
  journal: {
    getEntry(date: string): Promise<JournalEntry>;
    saveEntry(entry: JournalEntry): Promise<JournalEntry>;
    getAnalytics(): Promise<JournalAnalytics>;
  };
  voice: {
    getCapabilities(): Promise<{ localWhisperInstalled: boolean; localTtsInstalled: boolean; localTtsEngine: 'piper' | 'kokoro' | 'browser' }>;
    transcribeLocalWav(wavBytes: ArrayBuffer): Promise<{ text: string; engine: string; error?: string }>;
    synthesizeLocalTts(text: string, voiceName?: string): Promise<{ wavBase64: string | null; engine: string; error?: string }>;
    onGlobalHotkey(cb: () => void): () => void;
  };
  settings: {
    get(): Promise<AppSettings>;
    update(patch: Partial<AppSettings>): Promise<AppSettings>;
  };
}

declare global {
  interface Window {
    cortex: CortexBridgeAPI;
  }
}
