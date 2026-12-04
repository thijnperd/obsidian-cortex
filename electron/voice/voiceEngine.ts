import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { ModelDownloader } from '../integrations/modelDownloader';

const execFileAsync = promisify(execFile);

export class VoiceEngine {
  constructor(private readonly downloader: ModelDownloader) {}

  public getCapabilities(): {
    localWhisperInstalled: boolean;
    localTtsInstalled: boolean;
    localTtsEngine: 'piper' | 'kokoro' | 'browser';
  } {
    const whisper = this.downloader.getWhisperPaths();
    const piper = this.downloader.getPiperPaths();
    const kokoro = this.downloader.getKokoroPaths();
    const localTtsEngine = piper.installed ? 'piper' : kokoro.installed ? 'kokoro' : 'browser';
    return {
      localWhisperInstalled: whisper.installed,
      localTtsInstalled: piper.installed || kokoro.installed,
      localTtsEngine,
    };
  }

  public async transcribeLocalWav(
    wavBytes: ArrayBuffer,
  ): Promise<{ text: string; engine: string; error?: string }> {
    const whisper = this.downloader.getWhisperPaths();
    if (!whisper.installed) {
      return {
        text: '',
        engine: 'browser-fallback',
        error: 'Optional whisper.cpp model is not downloaded. Using browser SpeechRecognition fallback.',
      };
    }

    const tmpWav = path.join(os.tmpdir(), `astrocortex-stt-${Date.now()}.wav`);
    try {
      fs.writeFileSync(tmpWav, Buffer.from(wavBytes));
      const { stdout } = await execFileAsync(
        whisper.exePath,
        ['-m', whisper.modelPath, '-f', tmpWav, '--no-timestamps', '-nt'],
        { windowsHide: true, timeout: 25000 },
      );
      return {
        text: stdout.trim(),
        engine: 'whisper.cpp',
      };
    } catch (err) {
      return {
        text: '',
        engine: 'whisper.cpp',
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      try {
        if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
      } catch {
        // ignore
      }
    }
  }

  public async synthesizeLocalTts(
    text: string,
  ): Promise<{ wavBase64: string | null; engine: string; error?: string }> {
    const piper = this.downloader.getPiperPaths();
    if (!piper.installed) {
      return {
        wavBase64: null,
        engine: 'browser-sapi',
      };
    }

    const tmpWav = path.join(os.tmpdir(), `astrocortex-tts-${Date.now()}.wav`);
    try {
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(
          piper.exePath,
          ['--model', piper.modelPath, '--output_file', tmpWav],
          { windowsHide: true },
        );
        proc.on('error', reject);
        proc.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`Piper exited with code ${code}`));
        });
        proc.stdin.write(text);
        proc.stdin.end();
      });

      const buf = fs.readFileSync(tmpWav);
      return {
        wavBase64: buf.toString('base64'),
        engine: 'piper',
      };
    } catch (err) {
      return {
        wavBase64: null,
        engine: 'piper',
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      try {
        if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav);
      } catch {
        // ignore
      }
    }
  }
}
