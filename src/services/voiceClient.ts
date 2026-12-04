// Free out-of-the-box Voice Pipeline:
// - STT: Uses optional downloaded whisper.cpp when installed, otherwise browser SpeechRecognition.
// - TTS: Uses optional downloaded Piper/Kokoro WAV synthesis when installed, otherwise browser SpeechSynthesis (Windows SAPI).
// - Live WebAudio AnalyserNode drives the 3D AudioSphere FFT visualizer in both modes.

export type VoicePhase = 'idle' | 'listening' | 'speaking' | 'processing';

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

export class VoiceClient {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private micStream: MediaStream | null = null;
  private fftData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));
  private recognition: SpeechRecognitionLike | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: BlobPart[] = [];
  private active = false;
  private phase: VoicePhase = 'idle';
  private syntheticEnergy = 0;

  private ensureAudioContext(): AudioContext {
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.78;
      this.fftData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  public getPhase(): VoicePhase {
    return this.phase;
  }

  public isActive(): boolean {
    return this.active;
  }

  /** Returns normalized 0..1 audio energy + 32-band FFT spectrum for the 3D AudioSphere. */
  public sampleSpectrum(): { energy: number; bands: Float32Array } {
    const bands = new Float32Array(32);
    if (this.analyser && this.phase === 'listening') {
      this.analyser.getByteFrequencyData(this.fftData);
      let sum = 0;
      for (let i = 0; i < 32; i += 1) {
        const v = (this.fftData[i] ?? 0) / 255;
        bands[i] = v;
        sum += v;
      }
      return { energy: Math.min(1, (sum / 32) * 1.8), bands };
    }

    if (this.phase === 'speaking') {
      this.syntheticEnergy = Math.max(0.25, Math.min(0.92, this.syntheticEnergy * 0.9 + 0.08));
      const t = performance.now() * 0.008;
      for (let i = 0; i < 32; i += 1) {
        bands[i] = Math.max(0.08, Math.min(1, 0.35 + 0.45 * Math.sin(t + i * 0.45) * Math.cos(t * 0.6)));
      }
      return { energy: this.syntheticEnergy, bands };
    }

    return { energy: 0.05, bands };
  }

  public async startListening(opts: {
    language?: string;
    onTranscript: (text: string, isFinal: boolean) => void;
    onPhaseChange: (phase: VoicePhase) => void;
    onError?: (err: string) => void;
  }): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.phase = 'listening';
    opts.onPhaseChange('listening');

    try {
      const ctx = this.ensureAudioContext();
      this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const source = ctx.createMediaStreamSource(this.micStream);
      if (this.analyser) source.connect(this.analyser);
    } catch {
      // Mic FFT unavailable in headless/no-mic environments; speech fallback still attempts
    }

    const caps = await window.cortex.voice.getCapabilities();
    if (caps.localWhisperInstalled && this.micStream) {
      this.recordedChunks = [];
      try {
        const recorder = new MediaRecorder(this.micStream);
        this.mediaRecorder = recorder;
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) this.recordedChunks.push(ev.data);
        };
        recorder.onstop = async () => {
          opts.onPhaseChange('processing');
          this.phase = 'processing';
          try {
            const blob = new Blob(this.recordedChunks, { type: 'audio/webm' });
            const wav = await encodeWebmToMono16kWav(blob);
            const res = await window.cortex.voice.transcribeLocalWav(wav);
            if (res.text) opts.onTranscript(res.text, true);
            else if (res.error) opts.onError?.(res.error);
          } catch (err) {
            opts.onError?.(err instanceof Error ? err.message : String(err));
          } finally {
            this.phase = 'idle';
            opts.onPhaseChange('idle');
          }
        };
        recorder.start();
        return;
      } catch {
        // Fall through to Web Speech API
      }
    }

    const SpeechCtor =
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

    if (typeof SpeechCtor === 'function') {
      const rec = new (SpeechCtor as new () => SpeechRecognitionLike)();
      rec.lang = opts.language === 'Dutch' ? 'nl-NL' : 'en-US';
      rec.continuous = false;
      rec.interimResults = true;
      rec.onresult = (ev) => {
        let combined = '';
        let hasFinal = false;
        for (let i = 0; i < ev.results.length; i += 1) {
          const r = ev.results[i];
          if (!r) continue;
          combined += r[0]?.transcript ?? '';
          if (r.isFinal) hasFinal = true;
        }
        opts.onTranscript(combined.trim(), hasFinal);
      };
      rec.onerror = (ev) => {
        opts.onError?.(ev.error || 'Speech recognition error');
        this.stopListening(opts.onPhaseChange);
      };
      rec.onend = () => {
        this.active = false;
        this.phase = 'idle';
        this.releaseMic();
        opts.onPhaseChange('idle');
      };
      this.recognition = rec;
      rec.start();
    } else {
      opts.onError?.('Live mic FFT active. Type a prompt or download optional whisper.cpp in Connections for offline STT.');
    }
  }

  public stopListening(onPhaseChange?: (phase: VoicePhase) => void): void {
    this.active = false;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
      this.mediaRecorder = null;
      this.releaseMic();
      return;
    }
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    this.releaseMic();
    this.phase = 'idle';
    onPhaseChange?.('idle');
  }

  private releaseMic(): void {
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) track.stop();
      this.micStream = null;
    }
  }

  public async speak(
    text: string,
    voiceName: string,
    onPhaseChange: (phase: VoicePhase) => void,
  ): Promise<void> {
    const clean = text.replace(/\[\[([^|\]]+)\|?[^\]]*\]\]/g, '$1').replace(/[*#`_]/g, '');
    if (!clean.trim()) return;

    this.phase = 'speaking';
    onPhaseChange('speaking');

    try {
      const local = await window.cortex.voice.synthesizeLocalTts(clean, voiceName);
      if (local.wavBase64) {
        const bin = atob(local.wavBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
        const ctx = this.ensureAudioContext();
        const audioBuf = await ctx.decodeAudioData(bytes.buffer.slice(0));
        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        if (this.analyser) src.connect(this.analyser);
        src.connect(ctx.destination);
        await new Promise<void>((resolve) => {
          src.onended = () => resolve();
          src.start();
        });
        this.phase = 'idle';
        onPhaseChange('idle');
        return;
      }
    } catch {
      // Fallback to browser SpeechSynthesis / Windows SAPI
    }

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      await new Promise<void>((resolve) => {
        const utter = new SpeechSynthesisUtterance(clean);
        utter.rate = 1.04;
        const voices = window.speechSynthesis.getVoices();
        const preferred = voices.find((v) =>
          v.name.toLowerCase().includes(voiceName.toLowerCase()),
        );
        if (preferred) utter.voice = preferred;
        utter.onend = () => resolve();
        utter.onerror = () => resolve();
        window.speechSynthesis.speak(utter);
      });
    }

    this.phase = 'idle';
    onPhaseChange('idle');
  }
}

async function encodeWebmToMono16kWav(blob: Blob): Promise<ArrayBuffer> {
  const ctx = new AudioContext({ sampleRate: 16000 });
  const arr = await blob.arrayBuffer();
  const decoded = await ctx.decodeAudioData(arr);
  const samples = decoded.getChannelData(0);
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  await ctx.close();
  return buffer;
}
