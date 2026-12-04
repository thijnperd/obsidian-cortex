import type {
  AgentChatMessage,
  AgentResponse,
  AppSettings,
  ToolArcKey,
  ToolExecutionEvent,
} from '../../src/types/ipc';
import type { CortexDatabase } from '../db/database';
import type { VaultEngine } from '../vault/vaultEngine';
import { fetchOpenMeteoWeather } from '../integrations/weather';
import { controlWindowsMedia, getWindowsMediaState } from '../integrations/smtc';
import { fetchMailInbox } from '../integrations/mail';

export class AgentEngine {
  private onToolEventCb?: (ev: ToolExecutionEvent) => void;

  constructor(
    private readonly db: CortexDatabase,
    private readonly vault: VaultEngine,
  ) {}

  public onToolEvent(cb: (ev: ToolExecutionEvent) => void): void {
    this.onToolEventCb = cb;
  }

  private emitTool(ev: ToolExecutionEvent): void {
    this.onToolEventCb?.(ev);
    if (ev.status !== 'running') {
      this.db.logActivity({
        id: ev.callId,
        tool: ev.tool,
        label: ev.label,
        status: ev.status,
        durationMs: ev.durationMs,
        summary: ev.summary ?? '',
        timestamp: ev.timestamp,
      });
    }
  }

  private async runTool<T>(
    runId: string,
    tool: ToolArcKey,
    label: string,
    widgetType: ToolExecutionEvent['widgetType'],
    fn: () => Promise<{ data: T; summary: string }>,
  ): Promise<{ event: ToolExecutionEvent; data: T }> {
    const callId = `${runId}-${tool}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const t0 = performance.now();
    this.emitTool({
      runId,
      callId,
      tool,
      label,
      status: 'running',
      durationMs: 0,
      timestamp: Date.now(),
    });

    try {
      const { data, summary } = await fn();
      const durationMs = Math.max(1, Math.round(performance.now() - t0));
      const ev: ToolExecutionEvent = {
        runId,
        callId,
        tool,
        label,
        status: 'done',
        durationMs,
        timestamp: Date.now(),
        widgetType,
        widgetData: data,
        summary,
      };
      this.emitTool(ev);
      return { event: ev, data };
    } catch (err) {
      const durationMs = Math.max(1, Math.round(performance.now() - t0));
      const ev: ToolExecutionEvent = {
        runId,
        callId,
        tool,
        label,
        status: 'error',
        durationMs,
        timestamp: Date.now(),
        summary: err instanceof Error ? err.message : String(err),
      };
      this.emitTool(ev);
      throw err;
    }
  }

  public async runPrompt(
    prompt: string,
    settings: AppSettings,
    history: AgentChatMessage[] = [],
  ): Promise<AgentResponse> {
    const runId = `run-${Date.now()}`;
    const lower = prompt.toLowerCase();
    const toolCalls: ToolExecutionEvent[] = [];
    const contextSnippets: string[] = [];
    const citedNoteIds: string[] = [];

    const wantsBriefing =
      /\b(brief|morning|overview|today|day|status|summary|what's up|whats up|check everything)\b/.test(lower);
    const wantsWeather = wantsBriefing || /\b(weather|rain|forecast|temperature|outside|umbrella)\b/.test(lower);
    const wantsCalendar = wantsBriefing || /\b(calendar|schedule|event|meeting|agenda|today|tomorrow)\b/.test(lower);
    const wantsMail = wantsBriefing || /\b(mail|email|inbox|unread|messages)\b/.test(lower);
    const wantsMusic =
      wantsBriefing ||
      /\b(music|song|track|play|pause|next|skip|previous|spotify|listening|audio)\b/.test(lower);
    const wantsMemory = /\b(remember|memory|memories|forget|preference|prefer)\b/.test(lower);

    // Handle explicit "remember ..." memory command immediately
    const rememberMatch = /^remember\s+(?:that\s+)?(.+)$/i.exec(prompt.trim());
    if (rememberMatch?.[1]) {
      const memText = rememberMatch[1].trim();
      const { event } = await this.runTool(runId, 'memory', 'Saving to agent memory', undefined, async () => {
        const saved = this.db.upsertMemory(`note-${Date.now()}`, memText, 'user-preference');
        return { data: saved, summary: `Saved memory: ${memText}` };
      });
      toolCalls.push(event);
    }

    if (wantsWeather) {
      const { event, data } = await this.runTool(
        runId,
        'weather',
        'Checking the weather',
        'weather',
        async () => {
          const w = await fetchOpenMeteoWeather(settings.weatherCity, settings.weatherLat, settings.weatherLon);
          return {
            data: w,
            summary: `${w.city}: ${w.temperatureC}°C, ${w.condition}${w.precipAlert ? ` (${w.precipAlert})` : ''}`,
          };
        },
      );
      toolCalls.push(event);
      contextSnippets.push(`Weather in ${data.city}: ${data.temperatureC}°C, ${data.condition}. ${data.precipAlert ?? 'No rain alert.'}`);
    }

    if (wantsCalendar) {
      const { event, data } = await this.runTool(
        runId,
        'calendar',
        'Checking your calendar',
        'calendar',
        async () => {
          const events = this.db.listCalendarEvents();
          const today = new Date().toISOString().slice(0, 10);
          const todayEvents = events.filter((e) => e.date >= today).slice(0, 6);
          return {
            data: { selectedDate: today, events },
            summary: `${todayEvents.length} upcoming event(s)`,
          };
        },
      );
      toolCalls.push(event);
      const summaryLines = data.events.slice(0, 4).map((e) => `- ${e.date} ${e.startTime} ${e.title}`);
      contextSnippets.push(`Upcoming calendar events:\n${summaryLines.join('\n') || 'None scheduled.'}`);
    }

    if (wantsMusic) {
      const action = /\b(next|skip)\b/.test(lower)
        ? 'next'
        : /\b(prev|previous|back)\b/.test(lower)
          ? 'previous'
          : /\b(play|pause|resume|stop)\b/.test(lower)
            ? 'play-pause'
            : null;
      const label = action ? `Media: ${action}` : 'Checking active media';
      const { event, data } = await this.runTool(runId, 'music', label, 'music', async () => {
        const m = action ? await controlWindowsMedia(action) : await getWindowsMediaState();
        return {
          data: m,
          summary: m.available ? `${m.title} — ${m.artist} (${m.status})` : 'No active Windows media session',
        };
      });
      toolCalls.push(event);
      if (data.available) {
        contextSnippets.push(`Now playing: "${data.title}" by ${data.artist} (${data.status}).`);
      }
    }

    if (wantsMail) {
      const { event, data } = await this.runTool(runId, 'mail', 'Checking your mail', 'mail', async () => {
        const inbox = await fetchMailInbox(settings);
        return {
          data: inbox,
          summary: inbox.configured ? `${inbox.unreadCount} unread message(s)` : 'Mail not configured yet',
        };
      });
      toolCalls.push(event);
      contextSnippets.push(
        data.configured
          ? `Mail inbox: ${data.unreadCount} unread, ${data.messages.length} recent.`
          : 'Mail IMAP is not configured yet (optional in Connections).',
      );
    }

    if (wantsMemory && !rememberMatch) {
      const { event, data } = await this.runTool(runId, 'memory', 'Recalling agent memory', undefined, async () => {
        const memories = this.db.listMemory();
        return { data: memories, summary: `${memories.length} stored memory item(s)` };
      });
      toolCalls.push(event);
      if (data.length > 0) {
        contextSnippets.push(
          `Stored memories:\n${data.slice(0, 5).map((m) => `- ${m.key}: ${m.content}`).join('\n')}`,
        );
      }
    }

    // Always search vault notes when query isn't purely media/weather
    const vaultRoot = this.vault.getVaultRoot();
    if (vaultRoot) {
      const { event, data } = await this.runTool(runId, 'notes', 'Searching your notes', 'notes', async () => {
        const hits = this.db.searchFts(vaultRoot, prompt, 6);
        const fallbackNotes =
          hits.length > 0
            ? hits
            : (this.vault.getSnapshot()?.notes.slice(0, 4).map((n) => ({
                id: n.id,
                title: n.title,
                folder: n.folder,
                excerpt: n.excerpt,
                score: 0.5,
                matchType: 'fts' as const,
              })) ?? []);
        return {
          data: { hits: fallbackNotes },
          summary: `Found ${fallbackNotes.length} relevant note(s)`,
        };
      });
      toolCalls.push(event);
      for (const h of data.hits) {
        citedNoteIds.push(h.id);
        contextSnippets.push(`Note [[${h.title}]] (${h.folder}): ${h.excerpt}`);
      }
    }

    // Generate final answer via configured provider or zero-download local synthesizer
    let text = '';
    if (settings.aiProvider === 'ollama') {
      text = await this.callOllama(prompt, contextSnippets, history, settings);
    } else if (settings.aiProvider === 'anthropic' && settings.anthropicKey) {
      text = await this.callAnthropic(prompt, contextSnippets, history, settings);
    } else if (settings.aiProvider === 'openai' && settings.openaiKey) {
      text = await this.callOpenAI(
        'https://api.openai.com/v1/chat/completions',
        settings.openaiKey,
        settings.aiModel || 'gpt-4o-mini',
        prompt,
        contextSnippets,
        history,
      );
    } else if (settings.aiProvider === 'openrouter' && settings.openrouterKey) {
      text = await this.callOpenAI(
        'https://openrouter.ai/api/v1/chat/completions',
        settings.openrouterKey,
        settings.aiModel || 'anthropic/claude-3.5-sonnet',
        prompt,
        contextSnippets,
        history,
      );
    }

    if (!text) {
      text = this.synthesizeLocalReply(prompt, toolCalls, citedNoteIds, contextSnippets);
    }

    return {
      runId,
      text,
      toolCalls,
      citedNoteIds,
    };
  }

  private synthesizeLocalReply(
    prompt: string,
    toolCalls: ToolExecutionEvent[],
    citedNoteIds: string[],
    contextSnippets: string[],
  ): string {
    if (rememberPrefix(prompt)) {
      return `Saved that to your persistent Astrocortex memory.`;
    }
    const parts: string[] = [];
    for (const tc of toolCalls) {
      if (tc.summary) {
        parts.push(`• **${tc.label}**: ${tc.summary} (${(tc.durationMs / 1000).toFixed(2)}s)`);
      }
    }
    if (citedNoteIds.length > 0) {
      parts.push(`\nTop vault matches: ${citedNoteIds.slice(0, 4).map((id) => `[[${id}]]`).join(', ')}.`);
    }
    if (parts.length === 0 && contextSnippets.length === 0) {
      return `Ready. Ask about your Obsidian notes, today's weather, calendar, mail, or Windows media playback — or optionally enable Ollama / BYOK keys in Connections.`;
    }
    return parts.join('\n');
  }

  private buildSystemPrompt(contextSnippets: string[]): string {
    return [
      'You are Astrocortex, a concise, voice-first deep-space knowledge assistant sitting on top of the user’s local Obsidian Markdown vault.',
      'Cite vault notes using [[Note Title]] syntax when relevant.',
      contextSnippets.length > 0 ? `Live tool & vault context:\n${contextSnippets.join('\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  private async callOllama(
    prompt: string,
    contextSnippets: string[],
    history: AgentChatMessage[],
    settings: AppSettings,
  ): Promise<string> {
    try {
      const base = (settings.ollamaUrl || 'http://127.0.0.1:11434').replace(/\/$/, '');
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: settings.aiModel || 'qwen2.5:3b',
          stream: false,
          messages: [
            { role: 'system', content: this.buildSystemPrompt(contextSnippets) },
            ...history.slice(-6),
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) return '';
      const data = (await res.json()) as { message?: { content?: string } };
      return data.message?.content?.trim() ?? '';
    } catch {
      return '';
    }
  }

  private async callAnthropic(
    prompt: string,
    contextSnippets: string[],
    history: AgentChatMessage[],
    settings: AppSettings,
  ): Promise<string> {
    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': settings.anthropicKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: settings.aiModel || 'claude-3-5-sonnet-latest',
          max_tokens: 700,
          system: this.buildSystemPrompt(contextSnippets),
          messages: [
            ...history.slice(-6).map((m) => ({ role: m.role, content: m.content })),
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) return '';
      const data = (await res.json()) as { content?: Array<{ text?: string }> };
      return data.content?.[0]?.text?.trim() ?? '';
    } catch {
      return '';
    }
  }

  private async callOpenAI(
    endpoint: string,
    apiKey: string,
    model: string,
    prompt: string,
    contextSnippets: string[],
    history: AgentChatMessage[],
  ): Promise<string> {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: this.buildSystemPrompt(contextSnippets) },
            ...history.slice(-6),
            { role: 'user', content: prompt },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (!res.ok) return '';
      const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      return data.choices?.[0]?.message?.content?.trim() ?? '';
    } catch {
      return '';
    }
  }
}

function rememberPrefix(prompt: string): boolean {
  return /^remember\s+/i.test(prompt.trim());
}

export async function embedWithOllama(
  text: string,
  ollamaUrl = 'http://127.0.0.1:11434',
  model = 'nomic-embed-text',
): Promise<Float32Array | null> {
  try {
    const res = await fetch(`${ollamaUrl.replace(/\/$/, '')}/api/embeddings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, prompt: text.slice(0, 6000) }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { embedding?: number[] };
    if (!Array.isArray(data.embedding) || data.embedding.length === 0) return null;
    return new Float32Array(data.embedding);
  } catch {
    return null;
  }
}
