import { JudgmentGrade, OrbKind, StageConfig } from '../types/game';
import marioKartSfxUrl from '../../sound/mariokarts.mp3';

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.1;

// Pentatonic / minor dance scales in Hz (root around C3/A2)
const STAGE_SCALES: Record<number, number[]> = {
  1: [130.81, 146.83, 164.81, 196.0, 220.0, 261.63], // C major pentatonic (warm)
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
  private bgmGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private bgmFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private marioKartBuffer: AudioBuffer | null = null;
  private marioKartLoading: Promise<void> | null = null;
  private marioKartAudio: HTMLAudioElement | null = null;

  private bgmVolume = 0.7;
  private sfxVolume = 0.85;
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

      this.bgmFilter = this.ctx.createBiquadFilter();
      this.bgmFilter.type = 'lowpass';
      this.bgmFilter.frequency.value = 14000;
      this.bgmFilter.Q.value = 1.5;

      this.bgmGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.bgmFilter.connect(this.bgmGain);
      this.bgmGain.connect(this.ctx.destination);
      this.sfxGain.connect(this.ctx.destination);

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
        // ignore if audio decode fails; HTMLAudio fallback remains available
      } finally {
        this.marioKartLoading = null;
      }
    })();
    return this.marioKartLoading;
  }

  public getMarioKartDurationMs(): number {
    if (this.marioKartBuffer) {
      return Math.max(1500, Math.round(this.marioKartBuffer.duration * 1000));
    }
    if (this.marioKartAudio && Number.isFinite(this.marioKartAudio.duration) && this.marioKartAudio.duration > 0) {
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
    const bgmTarget = this.bgmMuted ? 0 : this.bgmVolume * 0.78;
    const sfxTarget = this.sfxMuted ? 0 : this.sfxVolume * 0.95;
    this.bgmGain.gain.cancelScheduledValues(now);
    this.sfxGain.gain.cancelScheduledValues(now);
    this.bgmGain.gain.setValueAtTime(bgmTarget, now);
    this.sfxGain.gain.setValueAtTime(sfxTarget, now);
  }

  public setStageConfig(cfg: StageConfig): void {
    this.stage = cfg.stage;
    this.bpm = cfg.bpm;
    this.beatsPerWall = cfg.beatsPerWall;
  }

  public setCallbacks(
    onKick: (() => void) | null,
    onBeat?: ((beatInWall: number, totalBeats: number) => void) | null,
  ): void {
    this.onKickCallback = onKick;
    this.onBeatCallback = onBeat ?? null;
  }

  public async startMusic(): Promise<void> {
    const ctx = await this.ensureContext();
    if (this.isPlaying) return;
    this.isPlaying = true;
    this.currentStep = 0;
    this.nextStepTime = ctx.currentTime + 0.05;
    this.timerId = window.setInterval(() => this.scheduler(), LOOKAHEAD_MS);
  }

  public stopMusic(): void {
    this.isPlaying = false;
    this.wallActive = false;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  /**
   * Starts a wall approach cycle synchronized to audioContext.currentTime.
   * Returns exact duration in seconds.
   */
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

  /**
   * Returns normalized wall progress [0..1+] and scale [0.20..1.00+].
   */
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
      // Last 3 beats countdown cue!
      const beatsLeft = this.beatsPerWall - currentBeat;
      if (beatsLeft <= 3 && beatsLeft >= 1) {
        this.playCountdownCue(beatsLeft);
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

    // Kick on every beat (0, 4, 8, 12)
    if (step % 4 === 0) {
      this.triggerKick(time);
      // Schedule visual kick pulse aligned with audio time
      const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
      if (this.onKickCallback) {
        window.setTimeout(() => {
          if (this.isPlaying && this.onKickCallback) this.onKickCallback();
        }, delayMs);
      }
    }

    // Snare/Clap on beats 2 & 4 (step 4 & 12)
    if (step === 4 || step === 12) {
      this.triggerSnare(time);
    }

    // Hi-hat on off-beats & 16ths in higher stages
    if (step % 2 === 1 || this.stage >= 5) {
      this.triggerHiHat(time, step % 4 === 2 ? 0.22 : 0.1);
    }

    // Bassline & synth arpeggio
    const scale = STAGE_SCALES[((this.stage - 1) % 8) + 1] ?? STAGE_SCALES[1];
    if (step % 2 === 0) {
      const note = scale[(step / 2 + this.stage) % scale.length];
      this.triggerBass(time, note * 0.5, step % 4 === 0 ? 0.28 : 0.18);
    }

    // Lead melody layer increases with stage
    const arpPattern = this.stage >= 6 ? [0, 2, 4, 5, 3, 2, 4, 1] : [0, 2, 3, 4];
    if (step % (this.stage >= 4 ? 2 : 4) === 0) {
      const idx = arpPattern[(step / 2) % arpPattern.length] % scale.length;
      this.triggerLead(time, scale[idx] * 2, 0.12 + this.stage * 0.012);
    }
  }

  private triggerKick(time: number): void {
    if (!this.ctx || !this.bgmFilter) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);

    gain.gain.setValueAtTime(0.85, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    osc.connect(gain);
    gain.connect(this.bgmFilter);
    osc.start(time);
    osc.stop(time + 0.17);
  }

  private triggerSnare(time: number): void {
    if (!this.ctx || !this.bgmFilter || !this.noiseBuffer) return;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1100;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.bgmFilter);
    noise.start(time);
    noise.stop(time + 0.12);
  }

  private triggerHiHat(time: number, level: number): void {
    if (!this.ctx || !this.bgmFilter || !this.noiseBuffer) return;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 6500;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.045);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.bgmFilter);
    noise.start(time);
    noise.stop(time + 0.05);
  }

  private triggerBass(time: number, freq: number, level: number): void {
    if (!this.ctx || !this.bgmFilter) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = this.stage >= 4 ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420 + this.stage * 90, time);

    gain.gain.setValueAtTime(level, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(this.bgmFilter);
    osc.start(time);
    osc.stop(time + 0.17);
  }

  private triggerLead(time: number, freq: number, level: number): void {
    if (!this.ctx || !this.bgmFilter) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = this.stage >= 6 ? 'square' : 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    gain.gain.setValueAtTime(level * 0.55, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);

    osc.connect(gain);
    gain.connect(this.bgmFilter);
    osc.start(time);
    osc.stop(time + 0.15);
  }

  private playCountdownCue(beatsLeft: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const freq = beatsLeft === 1 ? 1046.5 : beatsLeft === 2 ? 880 : 698.46;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playStartCountdownBeep(isGo: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = isGo ? 'triangle' : 'sine';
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

    // Rising adrenaline pitch multiplier as combo builds (caps at +1 octave)
    const comboSemitones = Math.min(12, Math.max(0, combo - 1));
    const comboPitchMult = Math.pow(2, comboSemitones / 12);

    if (grade === 'PERFECT') {
      // Harmonic high chord in current stage key + rising combo sparkle
      const chord = [scale[0] * 4, scale[2] * 4, scale[4] * 4, scale[5] * 4 * comboPitchMult];
      chord.forEach((freq, i) => {
        if (!this.ctx || !this.sfxGain) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = i === 3 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.025);
        gain.gain.setValueAtTime(0.30, now + i * 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(now + i * 0.025);
        osc.stop(now + 0.5);
      });
    } else if (grade === 'GREAT') {
      [scale[0] * 3, scale[2] * 3 * comboPitchMult].forEach((freq, i) => {
        if (!this.ctx || !this.sfxGain) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.03);
        gain.gain.setValueAtTime(0.28, now + i * 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(now + i * 0.03);
        osc.stop(now + 0.3);
      });
    } else if (grade === 'GOOD') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440 * comboPitchMult, now);
      osc.frequency.linearRampToValueAtTime(554.37 * comboPitchMult, now + 0.12);
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.21);
    } else {
      // MISS: shattering stone crash + low thud
      if (this.noiseBuffer) {
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'bandpass';
        lp.frequency.setValueAtTime(900, now);
        lp.frequency.exponentialRampToValueAtTime(180, now + 0.45);
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.55, now);
        ng.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        noise.connect(lp);
        lp.connect(ng);
        ng.connect(this.sfxGain);
        noise.start(now);
        noise.stop(now + 0.5);
      }
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(140, now);
      osc.frequency.exponentialRampToValueAtTime(45, now + 0.35);
      gain.gain.setValueAtTime(0.42, now);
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
    // Low-pass sweep on BGM
    this.bgmFilter.frequency.cancelScheduledValues(now);
    this.bgmFilter.frequency.setValueAtTime(14000, now);
    this.bgmFilter.frequency.exponentialRampToValueAtTime(380, now + 0.25);
    this.bgmFilter.frequency.exponentialRampToValueAtTime(14000, now + 1.1);

    // Alert synth SFX
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(660, now + 0.08);
    osc.frequency.setValueAtTime(990, now + 0.16);
    gain.gain.setValueAtTime(0.32, now);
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
    if (kind === 'red_decoy') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.linearRampToValueAtTime(110, now + 0.18);
    } else if (kind === 'purple_sabotage') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(1040, now + 0.16);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(kind === 'gold_bonus' ? 880 : 659.25, now);
      osc.frequency.exponentialRampToValueAtTime(kind === 'gold_bonus' ? 1318.5 : 987.77, now + 0.14);
    }
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.21);
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const bufferSize = ctx.sampleRate * 0.5;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }
}

export const beatEngine = new BeatEngine();
