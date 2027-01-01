import { JudgmentGrade, OrbKind, StageConfig } from '../types/game';
import marioKartSfxUrl from '../../sound/mariokarts.mp3';
import kiAttack1Url from '../../sound/ki_attack_1.wav';
import kiAttack2Url from '../../sound/ki_attack_2.wav';
import themeBgmUrl from '../../sound/theme.mp3';

// Auto-discover all stageX.mp3 / stageX_a.mp3 / stageX_b.mp3 inside sound/bgm/
const BGM_MODULES = import.meta.glob('../../sound/bgm/*.mp3', {
  eager: true,
  import: 'default',
}) as Record<string, string>;

const STAGE_BGM_POOL: Record<number, string[]> = {};
for (const [path, url] of Object.entries(BGM_MODULES)) {
  const m = path.match(/\/stage(\d+)(?:_[a-z0-9]+)?\.mp3$/i);
  if (m) {
    const st = Number(m[1]);
    if (!STAGE_BGM_POOL[st]) STAGE_BGM_POOL[st] = [];
    STAGE_BGM_POOL[st].push(url);
  }
}

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.1;

// Energetic dance / arcade scales in Hz (root around C3/A2)
const STAGE_SCALES: Record<number, number[]> = {
  1: [130.81, 146.83, 164.81, 196.0, 220.0, 261.63], // C major pentatonic
  2: [146.83, 174.61, 196.0, 220.0, 261.63, 293.66], // D minor funk
  3: [164.81, 196.0, 220.0, 246.94, 293.66, 329.63], // E minor electro
  4: [130.81, 155.56, 174.61, 196.0, 233.08, 261.63], // C minor acid
  5: [174.61, 207.65, 233.08, 261.63, 311.13, 349.23], // F minor party
  6: [196.0, 220.0, 246.94, 293.66, 329.63, 392.0], // G mixolydian mirror
  7: [220.0, 261.63, 293.66, 329.63, 392.0, 440.0], // A minor turbo
  8: [123.47, 146.83, 164.81, 185.0, 220.0, 246.94], // B phrygian boss
};

export class BeatEngine {
  private ctx: AudioContext | null = null;
  private masterComp: DynamicsCompressorNode | null = null;
  private bgmGain: GainNode | null = null;
  private bgmDuckGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private bgmFilter: BiquadFilterNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private marioKartBuffer: AudioBuffer | null = null;
  private marioKartLoading: Promise<void> | null = null;
  private marioKartAudio: HTMLAudioElement | null = null;
  private kiAttackBuffers: AudioBuffer[] = [];
  private kiAttackLoading: Promise<void> | null = null;

  // Stage 1-16 real MP3 BGM cache & random track selector
  private bgmBuffersByUrl = new Map<string, AudioBuffer>();
  private bgmLoadingUrls = new Set<string>();
  private selectedStageUrl = new Map<number, string>();
  private activeBgmSource: AudioBufferSourceNode | null = null;
  private activeBgmStage = 0;

  // Game lobby / calibration / stage-break theme music
  private themeBuffer: AudioBuffer | null = null;
  private themeLoading: Promise<void> | null = null;
  private activeThemeSource: AudioBufferSourceNode | null = null;
  private themeRequested = false;

  private bgmVolume = 0.75;
  private sfxVolume = 0.9;
  private bgmMuted = false;
  private sfxMuted = false;

  private isPlaying = false;
  private timerId: number | null = null;
  private nextStepTime = 0;
  private currentStep = 0; // 16th-note steps (4 steps per beat)

  private stage = 1;
  private bpm = 100;
  private beatsPerWall = 8;
  private speedMultiplier = 1.0;

  // Wall cycle timing anchored to audioContext.currentTime (with performance.now() fallback if suspended)
  private wallStartTime = 0;
  private wallStartPerfMs = 0;
  private wallDurationSec = 4.8;
  private wallActive = false;

  private onKickCallback: (() => void) | null = null;
  private onBeatCallback: ((beatInWall: number, totalBeats: number) => void) | null = null;
  private lastNotifiedBeat = -1;

  public async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      // Master bus compressor for loud, punchy commercial arcade mix
      this.masterComp = this.ctx.createDynamicsCompressor();
      this.masterComp.threshold.value = -14;
      this.masterComp.knee.value = 18;
      this.masterComp.ratio.value = 6;
      this.masterComp.attack.value = 0.004;
      this.masterComp.release.value = 0.14;
      this.masterComp.connect(this.ctx.destination);

      this.bgmFilter = this.ctx.createBiquadFilter();
      this.bgmFilter.type = 'lowpass';
      this.bgmFilter.frequency.value = 16000;
      this.bgmFilter.Q.value = 1.2;

      this.bgmGain = this.ctx.createGain();
      this.bgmDuckGain = this.ctx.createGain();
      this.bgmDuckGain.gain.value = 1.0;
      this.sfxGain = this.ctx.createGain();

      // Subtle stereo-style echo delay for lead & arcade SFX
      this.delayNode = this.ctx.createDelay(0.5);
      this.delayNode.delayTime.value = 0.18;
      this.delayFeedback = this.ctx.createGain();
      this.delayFeedback.gain.value = 0.28;
      const delayFilter = this.ctx.createBiquadFilter();
      delayFilter.type = 'lowpass';
      delayFilter.frequency.value = 2800;

      this.delayNode.connect(delayFilter);
      delayFilter.connect(this.delayFeedback);
      this.delayFeedback.connect(this.delayNode);
      delayFilter.connect(this.bgmGain);

      this.bgmFilter.connect(this.bgmGain);
      this.bgmGain.connect(this.bgmDuckGain);
      this.bgmDuckGain.connect(this.masterComp);
      this.sfxGain.connect(this.masterComp);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.applyVolumes();
    }
    if (!this.marioKartAudio) {
      this.marioKartAudio = new Audio(marioKartSfxUrl);
      this.marioKartAudio.preload = 'auto';
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    await this.preloadMarioKartSfx();
    void this.preloadKiAttackSfx();
    return this.ctx;
  }

  private preloadMarioKartSfx(): Promise<void> {
    if (!this.ctx || this.marioKartBuffer) return Promise.resolve();
    if (this.marioKartLoading) return this.marioKartLoading;
    this.marioKartLoading = (async () => {
      try {
        const resp = await fetch(marioKartSfxUrl);
        const arr = await resp.arrayBuffer();
        if (this.ctx) {
          this.marioKartBuffer = await this.ctx.decodeAudioData(arr);
        }
      } catch {
        // ignore; HTMLAudio fallback remains available
      } finally {
        this.marioKartLoading = null;
      }
    })();
    return this.marioKartLoading;
  }

  private preloadKiAttackSfx(): Promise<void> {
    if (!this.ctx || this.kiAttackBuffers.length >= 2) return Promise.resolve();
    if (this.kiAttackLoading) return this.kiAttackLoading;
    this.kiAttackLoading = (async () => {
      try {
        const urls = [kiAttack1Url, kiAttack2Url];
        const decoded: AudioBuffer[] = [];
        for (const url of urls) {
          const resp = await fetch(url);
          const arr = await resp.arrayBuffer();
          if (this.ctx) {
            decoded.push(await this.ctx.decodeAudioData(arr));
          }
        }
        if (decoded.length > 0) {
          this.kiAttackBuffers = decoded;
        }
      } catch {
        // ignore; HTMLAudio fallback remains available
      } finally {
        this.kiAttackLoading = null;
      }
    })();
    return this.kiAttackLoading;
  }

  public playKiAttackSfx(): boolean {
    if (this.sfxMuted) return false;
    if (this.ctx && this.sfxGain && this.kiAttackBuffers.length > 0) {
      const buf =
        this.kiAttackBuffers[Math.floor(Math.random() * this.kiAttackBuffers.length)];
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const boost = this.ctx.createGain();
      boost.gain.value = 1.25;
      src.connect(boost);
      boost.connect(this.sfxGain);
      this.setBgmDucking(true);
      src.onended = () => {
        this.setBgmDucking(false);
        try {
          src.disconnect();
          boost.disconnect();
        } catch {
          // ignore
        }
      };
      src.start();
      return true;
    }

    const fallbackUrls = [kiAttack1Url, kiAttack2Url];
    const url = fallbackUrls[Math.floor(Math.random() * fallbackUrls.length)];
    try {
      const audio = new Audio(url);
      audio.volume = Math.min(1, this.sfxVolume);
      this.setBgmDucking(true);
      audio.onended = () => this.setBgmDucking(false);
      void audio.play().catch(() => this.setBgmDucking(false));
      return true;
    } catch {
      return false;
    }
  }

  public getMarioKartDurationMs(): number {
    if (this.marioKartBuffer) {
      return Math.max(1500, Math.round(this.marioKartBuffer.duration * 1000));
    }
    if (
      this.marioKartAudio &&
      Number.isFinite(this.marioKartAudio.duration) &&
      this.marioKartAudio.duration > 0
    ) {
      return Math.max(1500, Math.round(this.marioKartAudio.duration * 1000));
    }
    return 3200;
  }

  public playMarioKartCountdown(onEnded?: () => void): number {
    const durationMs = this.getMarioKartDurationMs();
    if (this.sfxMuted) {
      window.setTimeout(() => onEnded?.(), durationMs);
      return durationMs;
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    if (this.ctx && this.sfxGain && this.marioKartBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.marioKartBuffer;
      const gain = this.ctx.createGain();
      gain.gain.value = 1.0;
      src.connect(gain);
      gain.connect(this.sfxGain);
      src.onended = () => onEnded?.();
      src.start(this.ctx.currentTime);
      return durationMs;
    }
    if (this.marioKartAudio) {
      this.marioKartAudio.currentTime = 0;
      this.marioKartAudio.muted = this.sfxMuted;
      this.marioKartAudio.volume = this.sfxMuted ? 0 : Math.max(0, Math.min(1, this.sfxVolume));
      this.marioKartAudio.onended = () => onEnded?.();
      void this.marioKartAudio.play().catch(() => {
        this.playStartCountdownBeep(false);
        window.setTimeout(() => onEnded?.(), durationMs);
      });
      return durationMs;
    }
    window.setTimeout(() => onEnded?.(), durationMs);
    return durationMs;
  }

  public setBgmDucking(ducked: boolean): void {
    if (!this.ctx || !this.bgmDuckGain) return;
    const now = this.ctx.currentTime;
    const target = ducked ? 0.32 : 1.0;
    this.bgmDuckGain.gain.setTargetAtTime(target, now, ducked ? 0.05 : 0.18);
  }

  public isSfxMuted(): boolean {
    return this.sfxMuted;
  }

  public async decodeAudioUrl(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    try {
      const resp = await fetch(url);
      const arr = await resp.arrayBuffer();
      return await this.ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  public playVoiceBuffer(buffer: AudioBuffer, onEnded?: () => void): boolean {
    if (this.sfxMuted || !this.ctx || !this.sfxGain) return false;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const gain = this.ctx.createGain();
    gain.gain.value = 2.2;
    src.connect(gain);
    gain.connect(this.sfxGain);
    src.onended = () => onEnded?.();
    src.start(this.ctx.currentTime);
    return true;
  }

  public getCurrentTime(): number {
    return this.ctx && this.ctx.state === 'running'
      ? this.ctx.currentTime
      : performance.now() / 1000;
  }

  public setVolumes(bgmVol: number, sfxVol: number, bgmMuted: boolean, sfxMuted: boolean): void {
    this.bgmVolume = bgmVol;
    this.sfxVolume = sfxVol;
    this.bgmMuted = bgmMuted;
    this.sfxMuted = sfxMuted;
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (this.marioKartAudio) {
      this.marioKartAudio.volume = this.sfxMuted ? 0 : Math.max(0, Math.min(1, this.sfxVolume));
      this.marioKartAudio.muted = this.sfxMuted;
    }
    if (!this.ctx || !this.bgmGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const bgmTarget = this.bgmMuted ? 0 : this.bgmVolume * 0.85;
    const sfxTarget = this.sfxMuted ? 0 : this.sfxVolume * 1.05;
    this.bgmGain.gain.cancelScheduledValues(now);
    this.sfxGain.gain.cancelScheduledValues(now);
    this.bgmGain.gain.setValueAtTime(bgmTarget, now);
    this.sfxGain.gain.setValueAtTime(sfxTarget, now);
  }

  public setStageConfig(cfg: StageConfig): void {
    const prevStage = this.stage;
    this.stage = cfg.stage;
    this.bpm = cfg.bpm;
    this.beatsPerWall = cfg.beatsPerWall;

    // Pick a random track from this stage's pool (e.g. stageX_a.mp3 / stageX_b.mp3)
    const pool = STAGE_BGM_POOL[cfg.stage];
    if (pool && pool.length > 0) {
      const picked = pool[Math.floor(Math.random() * pool.length)];
      this.selectedStageUrl.set(cfg.stage, picked);
      void this.preloadStageBgmUrl(cfg.stage, picked);
    }
    if (this.isPlaying && prevStage !== cfg.stage) {
      this.syncStageBgmPlayback();
    }
  }

  private async preloadStageBgmUrl(stage: number, url: string): Promise<void> {
    if (!url || !this.ctx || this.bgmBuffersByUrl.has(url) || this.bgmLoadingUrls.has(url)) {
      return;
    }
    this.bgmLoadingUrls.add(url);
    try {
      const resp = await fetch(url);
      const arr = await resp.arrayBuffer();
      if (this.ctx) {
        const buf = await this.ctx.decodeAudioData(arr);
        // Keep at most 2 decoded BGM buffers in RAM to avoid iOS Safari memory pressure in later stages
        while (this.bgmBuffersByUrl.size >= 2) {
          const oldestKey = this.bgmBuffersByUrl.keys().next().value;
          if (!oldestKey) break;
          this.bgmBuffersByUrl.delete(oldestKey);
        }
        this.bgmBuffersByUrl.set(url, buf);
        if (this.isPlaying && this.stage === stage && this.selectedStageUrl.get(stage) === url) {
          this.syncStageBgmPlayback();
        }
      }
    } catch {
      // Fall back to synthesized BGM if fetch/decode fails
    } finally {
      this.bgmLoadingUrls.delete(url);
    }
  }

  private stopStageBgmSource(): void {
    if (this.activeBgmSource) {
      try {
        this.activeBgmSource.stop();
        this.activeBgmSource.disconnect();
      } catch {
        // ignore already stopped
      }
      this.activeBgmSource = null;
      this.activeBgmStage = 0;
    }
  }

  private syncStageBgmPlayback(): void {
    if (!this.ctx || !this.bgmFilter || !this.isPlaying) return;
    const url = this.selectedStageUrl.get(this.stage);
    const buf = url ? this.bgmBuffersByUrl.get(url) : undefined;
    if (!buf) {
      this.stopStageBgmSource();
      return;
    }
    if (this.activeBgmStage === this.stage && this.activeBgmSource) {
      return;
    }
    this.stopStageBgmSource();
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.bgmFilter);
    src.start(this.ctx.currentTime + 0.02);
    this.activeBgmSource = src;
    this.activeBgmStage = this.stage;
  }

  public setCallbacks(
    onKick: (() => void) | null,
    onBeat?: ((beatInWall: number, totalBeats: number) => void) | null,
  ): void {
    this.onKickCallback = onKick;
    this.onBeatCallback = onBeat ?? null;
  }

  public async preloadThemeMusic(): Promise<void> {
    if (this.themeBuffer) return;
    if (!this.themeLoading) {
      this.themeLoading = (async () => {
        try {
          const ctx = await this.ensureContext();
          const resp = await fetch(themeBgmUrl);
          const arr = await resp.arrayBuffer();
          if (this.ctx === ctx) {
            this.themeBuffer = await ctx.decodeAudioData(arr);
          }
        } catch {
          // ignore load/decode failure
        } finally {
          this.themeLoading = null;
        }
      })();
    }
    await this.themeLoading;
  }

  public async startThemeMusic(): Promise<void> {
    this.themeRequested = true;
    const ctx = await this.ensureContext();
    if (!this.themeRequested || this.isPlaying) return;

    await this.preloadThemeMusic();

    if (!this.themeRequested || this.isPlaying || !this.themeBuffer || !this.ctx || !this.bgmFilter) {
      return;
    }
    if (this.activeThemeSource) return;

    const src = this.ctx.createBufferSource();
    src.buffer = this.themeBuffer;
    src.loop = true;
    src.connect(this.bgmFilter);
    src.start(ctx.currentTime + 0.02);
    this.activeThemeSource = src;
  }

  public stopThemeMusic(): void {
    this.themeRequested = false;
    if (this.activeThemeSource) {
      try {
        this.activeThemeSource.stop();
        this.activeThemeSource.disconnect();
      } catch {
        // ignore already stopped
      }
      this.activeThemeSource = null;
    }
  }

  public async startMusic(): Promise<void> {
    this.stopThemeMusic();
    const ctx = await this.ensureContext();
    const pool = STAGE_BGM_POOL[this.stage];
    if (pool && pool.length > 0) {
      const url = this.selectedStageUrl.get(this.stage) ?? pool[Math.floor(Math.random() * pool.length)];
      this.selectedStageUrl.set(this.stage, url);
      void this.preloadStageBgmUrl(this.stage, url);
    }
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.currentStep = 0;
    this.nextStepTime = ctx.currentTime + 0.05;
    this.syncStageBgmPlayback();
    this.timerId = window.setInterval(() => this.scheduler(), LOOKAHEAD_MS);
  }

  public stopMusic(): void {
    this.isPlaying = false;
    this.wallActive = false;
    this.stopThemeMusic();
    this.stopStageBgmSource();
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  public startWallCycle(beatsPerWall: number, speedMultiplier = 1.0): number {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    this.beatsPerWall = beatsPerWall;
    this.speedMultiplier = speedMultiplier;
    const beatSec = 60 / (this.bpm * speedMultiplier);
    this.wallDurationSec = beatsPerWall * beatSec;
    this.wallStartTime = this.getCurrentTime();
    this.wallStartPerfMs = performance.now();
    this.wallActive = true;
    this.lastNotifiedBeat = -1;
    return this.wallDurationSec;
  }

  public stopWallCycle(): void {
    this.wallActive = false;
  }

  public getWallProgress(): { progress: number; scale: number; remainingBeats: number } {
    if (!this.wallActive) {
      return { progress: 0, scale: 0.2, remainingBeats: this.beatsPerWall };
    }
    const elapsed =
      this.ctx && this.ctx.state === 'running'
        ? Math.max(0, this.ctx.currentTime - this.wallStartTime)
        : Math.max(0, (performance.now() - this.wallStartPerfMs) / 1000);
    const progress = elapsed / Math.max(0.2, this.wallDurationSec);
    const scale = 0.2 + progress * 0.8;
    const beatSec = this.wallDurationSec / this.beatsPerWall;
    const currentBeat = Math.floor(elapsed / beatSec);
    const remainingBeats = Math.max(0, this.beatsPerWall - currentBeat);

    if (currentBeat !== this.lastNotifiedBeat && currentBeat < this.beatsPerWall) {
      this.lastNotifiedBeat = currentBeat;
      if (this.onBeatCallback) {
        this.onBeatCallback(currentBeat, this.beatsPerWall);
      }
      const beatsLeft = this.beatsPerWall - currentBeat;
      if (beatsLeft <= 3 && beatsLeft >= 1) {
        this.playCountdownCue(beatsLeft);
      }
      // Subtle tension riser on the final 2 beats before impact
      if (beatsLeft === 2) {
        this.playTensionRiser(beatSec * 1.9);
      }
    }

    return { progress, scale, remainingBeats };
  }

  private scheduler(): void {
    if (!this.ctx || !this.isPlaying) return;
    const effectiveBpm = this.bpm * Math.min(1.35, Math.max(0.85, this.speedMultiplier));
    const stepSec = 60 / effectiveBpm / 4; // 16th note

    while (this.nextStepTime < this.ctx.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleStep(this.currentStep, this.nextStepTime);
      this.nextStepTime += stepSec;
      this.currentStep = (this.currentStep + 1) % 16;
    }
  }

  private scheduleStep(step: number, time: number): void {
    if (!this.ctx || !this.bgmFilter) return;

    // Visual kick pulse still fires on every beat even when real MP3 BGM is playing
    const usingRealMp3 = this.activeBgmStage === this.stage && this.activeBgmSource !== null;

    if (step % 4 === 0) {
      if (!usingRealMp3) this.triggerKick(time);
      const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
      if (this.onKickCallback) {
        window.setTimeout(() => {
          if (this.isPlaying && this.onKickCallback) this.onKickCallback();
        }, delayMs);
      }
    }

    // Skip synthesized BGM notes when real MP3 BGM track is actively playing
    if (usingRealMp3) return;

    // 2. Layered Clap + Snare on beats 2 & 4 (step 4 & 12)
    if (step === 4 || step === 12) {
      this.triggerSnareClap(time);
    }

    // 3. Driving off-beat open hi-hat + crisp 16th closed hats
    if (step % 4 === 2) {
      this.triggerHiHat(time, 0.30, 0.09); // Open off-beat hat
    } else if (step % 2 === 1 || this.stage >= 5) {
      this.triggerHiHat(time, 0.14, 0.035);
    }

    const scale = STAGE_SCALES[((this.stage - 1) % 8) + 1] ?? STAGE_SCALES[1];

    // 4. Driving Off-beat / Octave Bassline
    if (step % 2 === 0) {
      const root = scale[(step === 0 ? 0 : Math.floor(step / 4)) % scale.length];
      const freq = step % 4 === 2 ? root : root * 0.5;
      this.triggerBass(time, freq, step % 4 === 2 ? 0.38 : 0.28);
    }

    // 5. Fat Detuned SuperSaw Chord Stabs (TV Game Show / Arcade energy!)
    if (step === 0 || step === 6 || step === 12) {
      this.triggerChordStab(time, [scale[0] * 2, scale[2] * 2, scale[4] * 2], 0.18);
    }

    // 6. Catchy Arcade Lead Riff with echo delay
    const arpPattern = this.stage >= 6 ? [0, 2, 4, 5, 3, 2, 4, 1] : [0, 2, 4, 3, 5, 4, 2, 1];
    if (step % 2 === 0) {
      const idx = arpPattern[(step / 2) % arpPattern.length] % scale.length;
      this.triggerLead(time, scale[idx] * 2, 0.20 + Math.min(0.12, this.stage * 0.01));
    }
  }

  private triggerKick(time: number): void {
    if (!this.ctx || !this.bgmFilter) return;
    // Sub body
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165, time);
    osc.frequency.exponentialRampToValueAtTime(45, time + 0.11);
    gain.gain.setValueAtTime(1.0, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);
    osc.connect(gain);
    gain.connect(this.bgmFilter);
    osc.start(time);
    osc.stop(time + 0.23);

    // Punchy transient click
    const click = this.ctx.createOscillator();
    const cGain = this.ctx.createGain();
    click.type = 'triangle';
    click.frequency.setValueAtTime(360, time);
    click.frequency.exponentialRampToValueAtTime(90, time + 0.025);
    cGain.gain.setValueAtTime(0.55, time);
    cGain.gain.exponentialRampToValueAtTime(0.001, time + 0.03);
    click.connect(cGain);
    cGain.connect(this.bgmFilter);
    click.start(time);
    click.stop(time + 0.035);
  }

  private triggerSnareClap(time: number): void {
    if (!this.ctx || !this.bgmFilter || !this.noiseBuffer) return;
    // Noise clap
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1850;
    filter.Q.value = 0.9;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.48, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.bgmFilter);
    noise.start(time);
    noise.stop(time + 0.17);

    // Snare body thump
    const body = this.ctx.createOscillator();
    const bGain = this.ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(210, time);
    body.frequency.exponentialRampToValueAtTime(110, time + 0.07);
    bGain.gain.setValueAtTime(0.35, time);
    bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.09);
    body.connect(bGain);
    bGain.connect(this.bgmFilter);
    body.start(time);
    body.stop(time + 0.1);
  }

  private triggerHiHat(time: number, level: number, dur: number): void {
    if (!this.ctx || !this.bgmFilter || !this.noiseBuffer) return;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6800;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.bgmFilter);
    noise.start(time);
    noise.stop(time + dur + 0.01);
  }

  private triggerBass(time: number, freq: number, level: number): void {
    if (!this.ctx || !this.bgmFilter) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc1.type = 'sawtooth';
    osc2.type = 'square';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.004, time); // slight fat detune

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(950 + this.stage * 80, time);
    lp.frequency.exponentialRampToValueAtTime(240, time + 0.15);

    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(gain);
    gain.connect(this.bgmFilter);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + 0.19);
    osc2.stop(time + 0.19);
  }

  private triggerChordStab(time: number, freqs: number[], level: number): void {
    if (!this.ctx || !this.bgmFilter) return;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3400, time);
    lp.frequency.exponentialRampToValueAtTime(900, time + 0.18);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);

    lp.connect(gain);
    gain.connect(this.bgmFilter);

    for (const f of freqs) {
      const o1 = this.ctx.createOscillator();
      const o2 = this.ctx.createOscillator();
      o1.type = 'sawtooth';
      o2.type = 'sawtooth';
      o1.frequency.setValueAtTime(f * 0.996, time);
      o2.frequency.setValueAtTime(f * 1.004, time);
      o1.connect(lp);
      o2.connect(lp);
      o1.start(time);
      o2.start(time);
      o1.stop(time + 0.23);
      o2.stop(time + 0.23);
    }
  }

  private triggerLead(time: number, freq: number, level: number): void {
    if (!this.ctx || !this.bgmFilter) return;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc2.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.005, time);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4200, time);

    gain.gain.setValueAtTime(level * 0.6, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    osc.connect(lp);
    osc2.connect(lp);
    lp.connect(gain);
    gain.connect(this.bgmFilter);
    if (this.delayNode) {
      gain.connect(this.delayNode);
    }
    osc.start(time);
    osc2.start(time);
    osc.stop(time + 0.17);
    osc2.stop(time + 0.17);
  }

  private playTensionRiser(durationSec: number): void {
    if (!this.ctx || !this.bgmFilter || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 3.5;
    bp.frequency.setValueAtTime(400, now);
    bp.frequency.exponentialRampToValueAtTime(4200, now + durationSec);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.02, now);
    gain.gain.exponentialRampToValueAtTime(0.28, now + durationSec);

    noise.connect(bp);
    bp.connect(gain);
    gain.connect(this.bgmFilter);
    noise.start(now);
    noise.stop(now + durationSec + 0.02);
  }

  private playCountdownCue(beatsLeft: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const freq = beatsLeft === 1 ? 1174.66 : beatsLeft === 2 ? 987.77 : 783.99;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playStartCountdownBeep(isGo: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isGo ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(isGo ? 1046.5 : 523.25, now);
    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.35 : 0.15));
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.36 : 0.16));
  }

  public playJudgmentSfx(grade: JudgmentGrade, combo = 1): void {
    if (!this.ctx || !this.sfxGain) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;
    const scaleKey = ((this.stage - 1) % 8) + 1;
    const scale = STAGE_SCALES[scaleKey] ?? STAGE_SCALES[1];

    const comboSemitones = Math.min(12, Math.max(0, combo - 1));
    const comboPitchMult = Math.pow(2, comboSemitones / 12);

    if (grade === 'PERFECT') {
      // Commercial Arcade Fanfare Chord + Sparkle Arpeggio + Sub Impact
      const chord = [scale[0] * 4, scale[2] * 4, scale[4] * 4, scale[5] * 4 * comboPitchMult];
      chord.forEach((freq, i) => {
        if (!this.ctx || !this.sfxGain) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = i >= 2 ? 'sawtooth' : 'triangle';
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 5200;

        osc.frequency.setValueAtTime(freq, now + i * 0.03);
        gain.gain.setValueAtTime(0.36, now + i * 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
        osc.connect(lp);
        lp.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(now + i * 0.03);
        osc.stop(now + 0.57);
      });

      // Shimmering high sparkle whoosh
      if (this.noiseBuffer) {
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 5500;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.28, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        noise.connect(hp);
        hp.connect(ng);
        ng.connect(this.sfxGain);
        noise.start(now);
        noise.stop(now + 0.26);
      }
    } else if (grade === 'GREAT') {
      [scale[0] * 3, scale[2] * 3, scale[4] * 3 * comboPitchMult].forEach((freq, i) => {
        if (!this.ctx || !this.sfxGain) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.03);
        gain.gain.setValueAtTime(0.34, now + i * 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(now + i * 0.03);
        osc.stop(now + 0.35);
      });
    } else if (grade === 'GOOD') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440 * comboPitchMult, now);
      osc.frequency.linearRampToValueAtTime(659.25 * comboPitchMult, now + 0.14);
      gain.gain.setValueAtTime(0.30, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.25);
    } else {
      // MISS: TV Show Buzzer + Stone Shatter Crash + Water Splash Roar!
      // 1. TV Game-Show Buzzer ("BUUUZZ!")
      [98, 103.8].forEach((freq) => {
        if (!this.ctx || !this.sfxGain) return;
        const buz = this.ctx.createOscillator();
        const bg = this.ctx.createGain();
        buz.type = 'sawtooth';
        buz.frequency.setValueAtTime(freq, now);
        buz.frequency.linearRampToValueAtTime(freq * 0.78, now + 0.45);
        bg.gain.setValueAtTime(0.38, now);
        bg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        buz.connect(bg);
        bg.connect(this.sfxGain);
        buz.start(now);
        buz.stop(now + 0.5);
      });

      // 2. Crash & Splash Noise
      if (this.noiseBuffer) {
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'bandpass';
        lp.frequency.setValueAtTime(1600, now);
        lp.frequency.exponentialRampToValueAtTime(220, now + 0.55);
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.72, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
        noise.connect(lp);
        lp.connect(ng);
        ng.connect(this.sfxGain);
        noise.start(now);
        noise.stop(now + 0.6);
      }

      // 3. Heavy Sub Impact
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(36, now + 0.35);
      gain.gain.setValueAtTime(0.6, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.4);
    }
  }

  public triggerSabotageSweep(): void {
    if (!this.ctx || !this.bgmFilter || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    this.bgmFilter.frequency.cancelScheduledValues(now);
    this.bgmFilter.frequency.setValueAtTime(16000, now);
    this.bgmFilter.frequency.exponentialRampToValueAtTime(380, now + 0.25);
    this.bgmFilter.frequency.exponentialRampToValueAtTime(16000, now + 1.1);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(660, now + 0.08);
    osc.frequency.setValueAtTime(990, now + 0.16);
    gain.gain.setValueAtTime(0.38, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.33);
  }

  public playOrbSfx(kind: OrbKind): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    if (kind === 'bomb_trap') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.28);
    } else if (kind === 'red_decoy') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.linearRampToValueAtTime(110, now + 0.18);
    } else if (kind === 'purple_sabotage') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(1040, now + 0.16);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(kind === 'gold_bonus' ? 880 : 659.25, now);
      osc.frequency.exponentialRampToValueAtTime(kind === 'gold_bonus' ? 1318.5 : 987.77, now + 0.16);
    }
    gain.gain.setValueAtTime(0.36, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const bufferSize = ctx.sampleRate * 0.65;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }
}

export const beatEngine = new BeatEngine();
