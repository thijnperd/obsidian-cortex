import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DownloadProgressEvent, OptionalDownloadId, OptionalDownloadItem } from '../../src/types/ipc';

const execFileAsync = promisify(execFile);

interface DownloadDef {
  id: OptionalDownloadId;
  category: 'ai' | 'stt' | 'tts';
  name: string;
  description: string;
  sizeLabel: string;
  requiresOllama?: boolean;
  ollamaModel?: string;
  files?: Array<{ url: string; destRel: string; archiveExtract?: 'zip' }>;
  checkRel?: string;
}

const CATALOG: DownloadDef[] = [
  {
    id: 'ollama-qwen',
    category: 'ai',
    name: 'Ollama · Qwen 2.5 (3B)',
    description: 'Optional local LLM model pulled via your local Ollama daemon.',
    sizeLabel: '~1.9 GB',
    requiresOllama: true,
    ollamaModel: 'qwen2.5:3b',
  },
  {
    id: 'ollama-embed',
    category: 'ai',
    name: 'Ollama · nomic-embed-text',
    description: 'Optional local 768-dim embedding model for sqlite-vec semantic search.',
    sizeLabel: '~274 MB',
    requiresOllama: true,
    ollamaModel: 'nomic-embed-text',
  },
  {
    id: 'whisper-cpp',
    category: 'stt',
    name: 'whisper.cpp + ggml-base.en',
    description: 'Optional offline Windows x64 speech-to-text binary + base English model (replaces browser STT fallback).',
    sizeLabel: '~152 MB',
    checkRel: 'whisper/ggml-base.en.bin',
    files: [
      {
        url: 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.4/whisper-bin-x64.zip',
        destRel: 'whisper/whisper-bin-x64.zip',
        archiveExtract: 'zip',
      },
      {
        url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin',
        destRel: 'whisper/ggml-base.en.bin',
      },
    ],
  },
  {
    id: 'piper-tts',
    category: 'tts',
    name: 'Piper TTS (Windows x64 + Amy)',
    description: 'Optional fast offline neural TTS voice (replaces Windows SAPI fallback).',
    sizeLabel: '~78 MB',
    checkRel: 'tts/piper/en_US-amy-medium.onnx',
    files: [
      {
        url: 'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip',
        destRel: 'tts/piper_windows_amd64.zip',
        archiveExtract: 'zip',
      },
      {
        url: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx',
        destRel: 'tts/piper/en_US-amy-medium.onnx',
      },
      {
        url: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/amy/medium/en_US-amy-medium.onnx.json',
        destRel: 'tts/piper/en_US-amy-medium.onnx.json',
      },
    ],
  },
  {
    id: 'kokoro-tts',
    category: 'tts',
    name: 'Kokoro-82M ONNX Voice Pack',
    description: 'Optional high-naturalness Kokoro-82M voice weights & config.',
    sizeLabel: '~310 MB',
    checkRel: 'tts/kokoro/kokoro-v1.0.onnx',
    files: [
      {
        url: 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx',
        destRel: 'tts/kokoro/kokoro-v1.0.onnx',
      },
      {
        url: 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin',
        destRel: 'tts/kokoro/voices-v1.0.bin',
      },
    ],
  },
];

export class ModelDownloader {
  private readonly modelsRoot: string;
  private ollamaUrl: string;
  private activeControllers = new Map<OptionalDownloadId, AbortController>();
  private progressState = new Map<OptionalDownloadId, { progress: number; statusText: string; downloading: boolean }>();
  private ollamaInstalledModels = new Set<string>();
  private onProgressCb?: (ev: DownloadProgressEvent) => void;

  constructor(userDataDir: string, ollamaUrl = 'http://127.0.0.1:11434') {
    this.modelsRoot = path.join(userDataDir, 'models');
    this.ollamaUrl = ollamaUrl;
  }

  public setOllamaUrl(url: string): void {
    this.ollamaUrl = url || 'http://127.0.0.1:11434';
  }

  public onProgress(cb: (ev: DownloadProgressEvent) => void): void {
    this.onProgressCb = cb;
  }

  public getModelsRoot(): string {
    return this.modelsRoot;
  }

  public getWhisperPaths(): { exePath: string; modelPath: string; installed: boolean } {
    const modelPath = path.join(this.modelsRoot, 'whisper', 'ggml-base.en.bin');
    const cliCandidate = path.join(this.modelsRoot, 'whisper', 'whisper-cli.exe');
    const mainCandidate = path.join(this.modelsRoot, 'whisper', 'main.exe');
    const exePath = fs.existsSync(cliCandidate) ? cliCandidate : mainCandidate;
    return {
      exePath,
      modelPath,
      installed: fs.existsSync(modelPath) && fs.existsSync(exePath),
    };
  }

  public getPiperPaths(): { exePath: string; modelPath: string; installed: boolean } {
    const exePath = path.join(this.modelsRoot, 'tts', 'piper', 'piper.exe');
    const modelPath = path.join(this.modelsRoot, 'tts', 'piper', 'en_US-amy-medium.onnx');
    return {
      exePath,
      modelPath,
      installed: fs.existsSync(exePath) && fs.existsSync(modelPath),
    };
  }

  public getKokoroPaths(): { modelPath: string; voicesPath: string; installed: boolean } {
    const modelPath = path.join(this.modelsRoot, 'tts', 'kokoro', 'kokoro-v1.0.onnx');
    const voicesPath = path.join(this.modelsRoot, 'tts', 'kokoro', 'voices-v1.0.bin');
    return {
      modelPath,
      voicesPath,
      installed: fs.existsSync(modelPath) && fs.existsSync(voicesPath),
    };
  }

  private async refreshOllamaTags(): Promise<void> {
    try {
      const res = await fetch(`${this.ollamaUrl.replace(/\/$/, '')}/api/tags`, {
        signal: AbortSignal.timeout(1200),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      this.ollamaInstalledModels.clear();
      for (const m of data.models ?? []) {
        if (m.name) this.ollamaInstalledModels.add(m.name);
      }
    } catch {
      // Ollama not running; keep empty set
    }
  }

  private isInstalled(def: DownloadDef): boolean {
    if (def.ollamaModel) {
      for (const name of this.ollamaInstalledModels) {
        if (name === def.ollamaModel || name.startsWith(`${def.ollamaModel}:`)) return true;
      }
      return false;
    }
    if (def.checkRel) {
      return fs.existsSync(path.join(this.modelsRoot, def.checkRel));
    }
    return false;
  }

  public async list(): Promise<OptionalDownloadItem[]> {
    await this.refreshOllamaTags();
    return CATALOG.map((def) => {
      const installed = this.isInstalled(def);
      const st = this.progressState.get(def.id);
      return {
        id: def.id,
        category: def.category,
        name: def.name,
        description: def.description,
        sizeLabel: def.sizeLabel,
        installed,
        downloading: st?.downloading ?? false,
        progress: installed ? 100 : (st?.progress ?? 0),
        statusText: installed ? 'Installed' : (st?.statusText ?? 'Optional — not downloaded'),
        localPath: def.checkRel ? path.join(this.modelsRoot, def.checkRel) : undefined,
        requiresOllama: def.requiresOllama,
      };
    });
  }

  private emitProgress(id: OptionalDownloadId, progress: number, downloading: boolean, installed: boolean, statusText: string): void {
    this.progressState.set(id, { progress, downloading, statusText });
    this.onProgressCb?.({ id, progress, downloading, installed, statusText });
  }

  public async start(id: OptionalDownloadId): Promise<OptionalDownloadItem> {
    const def = CATALOG.find((d) => d.id === id);
    if (!def) throw new Error(`Unknown download id: ${id}`);
    if (this.activeControllers.has(id)) {
      return (await this.list()).find((i) => i.id === id)!;
    }

    const controller = new AbortController();
    this.activeControllers.set(id, controller);
    this.emitProgress(id, 1, true, false, 'Starting optional download...');

    void this.runDownload(def, controller.signal).finally(() => {
      this.activeControllers.delete(id);
    });

    return (await this.list()).find((i) => i.id === id)!;
  }

  private async runDownload(def: DownloadDef, signal: AbortSignal): Promise<void> {
    try {
      if (def.ollamaModel) {
        await this.pullOllamaModel(def.id, def.ollamaModel, signal);
        await this.refreshOllamaTags();
        this.emitProgress(def.id, 100, false, true, 'Installed via Ollama');
        return;
      }

      const files = def.files ?? [];
      for (let i = 0; i < files.length; i += 1) {
        const f = files[i]!;
        const destPath = path.join(this.modelsRoot, f.destRel);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        await this.downloadFile(f.url, destPath, signal, (pct) => {
          const overall = Math.round(((i + pct / 100) / files.length) * 95);
          this.emitProgress(def.id, overall, true, false, `Downloading (${i + 1}/${files.length}) ${pct}%`);
        });

        if (f.archiveExtract === 'zip') {
          this.emitProgress(def.id, 96, true, false, 'Extracting archive...');
          await this.extractZipWindows(destPath, path.dirname(destPath));
          try {
            fs.unlinkSync(destPath);
          } catch {
            // ignore
          }
        }
      }

      const installed = this.isInstalled(def);
      this.emitProgress(def.id, installed ? 100 : 0, false, installed, installed ? 'Installed' : 'Verification failed');
    } catch (err) {
      const msg = err instanceof Error && err.name === 'AbortError'
        ? 'Download cancelled'
        : `Error: ${err instanceof Error ? err.message : String(err)}`;
      this.emitProgress(def.id, 0, false, false, msg);
    }
  }

  private async pullOllamaModel(id: OptionalDownloadId, model: string, signal: AbortSignal): Promise<void> {
    const res = await fetch(`${this.ollamaUrl.replace(/\/$/, '')}/api/pull`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: model, stream: true }),
      signal,
    });
    if (!res.ok || !res.body) {
      throw new Error(`Ollama is not running at ${this.ollamaUrl} (HTTP ${res.status}).`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const obj = JSON.parse(line) as { status?: string; total?: number; completed?: number };
          const pct = obj.total && obj.completed
            ? Math.min(99, Math.round((obj.completed / obj.total) * 100))
            : 15;
          this.emitProgress(id, pct, true, false, obj.status || 'Pulling model...');
        } catch {
          // ignore partial JSON line
        }
      }
    }
  }

  private async downloadFile(
    url: string,
    destPath: string,
    signal: AbortSignal,
    onPct: (pct: number) => void,
  ): Promise<void> {
    const res = await fetch(url, { signal });
    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    const total = Number(res.headers.get('content-length') || 0);
    const tmpPath = `${destPath}.part`;
    const stream = fs.createWriteStream(tmpPath);
    const reader = res.body.getReader();
    let received = 0;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          received += value.byteLength;
          stream.write(Buffer.from(value));
          if (total > 0) onPct(Math.min(100, Math.round((received / total) * 100)));
        }
      }
      await new Promise<void>((resolve, reject) => {
        stream.end(() => resolve());
        stream.on('error', reject);
      });
      fs.renameSync(tmpPath, destPath);
    } catch (err) {
      stream.destroy();
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      throw err;
    }
  }

  private async extractZipWindows(zipPath: string, destDir: string): Promise<void> {
    if (process.platform !== 'win32') return;
    const escapedZip = zipPath.replace(/'/g, "''");
    const escapedDest = destDir.replace(/'/g, "''");
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`,
      ],
      { windowsHide: true, timeout: 120000 },
    );
  }

  public async cancel(id: OptionalDownloadId): Promise<OptionalDownloadItem> {
    const controller = this.activeControllers.get(id);
    if (controller) {
      controller.abort();
      this.activeControllers.delete(id);
    }
    this.emitProgress(id, 0, false, false, 'Cancelled');
    return (await this.list()).find((i) => i.id === id)!;
  }

  public async remove(id: OptionalDownloadId): Promise<OptionalDownloadItem> {
    const def = CATALOG.find((d) => d.id === id);
    if (!def) throw new Error(`Unknown download id: ${id}`);
    if (def.ollamaModel) {
      try {
        await fetch(`${this.ollamaUrl.replace(/\/$/, '')}/api/delete`, {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: def.ollamaModel }),
        });
      } catch {
        // ignore
      }
    } else if (def.files) {
      for (const f of def.files) {
        const target = path.join(this.modelsRoot, f.destRel);
        try {
          if (fs.existsSync(target)) fs.unlinkSync(target);
        } catch {
          // ignore
        }
      }
    }
    this.emitProgress(id, 0, false, false, 'Removed');
    return (await this.list()).find((i) => i.id === id)!;
  }
}
