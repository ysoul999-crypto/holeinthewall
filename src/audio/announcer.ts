import { beatEngine } from './beatEngine';

export type AnnouncerCategory = 'approaching' | 'perfect' | 'miss' | 'combo' | (string & {});

export interface VoiceLineDef {
  id: string;
  category: AnnouncerCategory;
  text: string;
}

// Auto-bundle all MP3 voiceovers inside sound/transitions/ for Vite + GitHub Pages
const VOICE_MODULES = import.meta.glob('../../sound/transitions/*.mp3', {
  eager: true,
  import: 'default',
}) as Record<string, string>;

const VOICE_URL_BY_ID = new Map<string, string>();
for (const [path, url] of Object.entries(VOICE_MODULES)) {
  const match = path.match(/\/([^/]+)\.mp3$/i);
  if (match) {
    VOICE_URL_BY_ID.set(match[1], url);
  }
}

export const VOICE_CATALOG: VoiceLineDef[] = [
  { id: 'start_01', category: 'approaching', text: '哇！牆開始動了！' },
  { id: 'start_02', category: 'approaching', text: '開始！' },
  { id: 'start_03', category: 'approaching', text: 'START!' },

  { id: 'perf_01', category: 'perfect', text: '百分之百成功！' },
  { id: 'perf_02', category: 'perfect', text: 'CLEAR!' },
  { id: 'perf_03', category: 'perfect', text: '完美過關！' },
  { id: 'perf_04', category: 'perfect', text: '這反應太棒了！！' },

  { id: 'miss_01', category: 'miss', text: '哈哈哈！爛透了！' },
  { id: 'miss_02', category: 'miss', text: '哈哈哈！你在搞什麼啊！' },
  { id: 'miss_03', category: 'miss', text: '喔！挑戰失敗！' },
  { id: 'miss_04', category: 'miss', text: '身體太僵硬了啦！你是機器人嗎？' },
  { id: 'miss_05', category: 'miss', text: '喂！你剛剛擺的到底是什麼奇怪的姿勢啊！' },
  { id: 'miss_06', category: 'miss', text: '你在幹什麼？！' },

  { id: 'combo_01', category: 'combo', text: 'Excellent！' },
  { id: 'combo_02', category: 'combo', text: '太棒了！！' },
  { id: 'combo_03', category: 'combo', text: 'Fantastic！！' },
];

const GLOBAL_COOLDOWN_MS = 2200;

export class HostAnnouncer {
  private buffers = new Map<string, AudioBuffer>();
  private loadingIds = new Set<string>();
  private preloaded = false;

  private lastPlayedIdByCategory = new Map<string, string>();
  private isSpeaking = false;
  private lastSpokeAtMs = 0;
  private queuedLine: VoiceLineDef | null = null;
  private queueTimerId: number | null = null;
  private currentSubtitle: { text: string; untilMs: number } | null = null;

  /**
   * Preloads voice clips in the background after AudioContext is resumed (non-blocking for iOS Safari).
   */
  public preloadAll(): void {
    if (this.preloaded) return;
    this.preloaded = true;
    for (const line of VOICE_CATALOG) {
      void this.ensureBuffer(line.id);
    }
  }

  private async ensureBuffer(id: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(id);
    if (cached) return cached;
    if (this.loadingIds.has(id)) return null;
    const url = VOICE_URL_BY_ID.get(id);
    if (!url) return null;

    this.loadingIds.add(id);
    try {
      const buf = await beatEngine.decodeAudioUrl(url);
      if (buf) this.buffers.set(id, buf);
      return buf;
    } finally {
      this.loadingIds.delete(id);
    }
  }

  public reset(): void {
    this.queuedLine = null;
    if (this.queueTimerId !== null) {
      clearTimeout(this.queueTimerId);
      this.queueTimerId = null;
    }
    this.isSpeaking = false;
    this.currentSubtitle = null;
    beatEngine.setBgmDucking(false);
  }

  public getSubtitle(nowMs: number): string | null {
    if (this.currentSubtitle && nowMs < this.currentSubtitle.untilMs) {
      return this.currentSubtitle.text;
    }
    return null;
  }

  /**
   * Triggers a random voice line from `category` respecting:
   * - Global cooldown (2.2s)
   * - Max 1 queued utterance (newest replaces older queued line)
   * - Smooth BGM ducking (68%) while speaking
   */
  public trigger(category: AnnouncerCategory, options: { priority?: boolean } = {}): void {
    if (beatEngine.isSfxMuted()) return;
    const pool = VOICE_CATALOG.filter((l) => l.category === category && VOICE_URL_BY_ID.has(l.id));
    if (pool.length === 0) return;

    const lastId = this.lastPlayedIdByCategory.get(category);
    const candidates = pool.length > 1 ? pool.filter((l) => l.id !== lastId) : pool;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];

    const now = performance.now();
    const elapsedSinceLast = now - this.lastSpokeAtMs;

    // If currently speaking or inside cooldown, store at most 1 queued item (newest wins)
    if (this.isSpeaking || elapsedSinceLast < GLOBAL_COOLDOWN_MS) {
      if (!options.priority && this.queuedLine) {
        return;
      }
      this.queuedLine = picked;
      this.scheduleQueueFlush(Math.max(80, GLOBAL_COOLDOWN_MS - elapsedSinceLast));
      return;
    }

    void this.playLine(picked);
  }

  private scheduleQueueFlush(delayMs: number): void {
    if (this.queueTimerId !== null) return;
    this.queueTimerId = window.setTimeout(() => {
      this.queueTimerId = null;
      if (this.isSpeaking) {
        this.scheduleQueueFlush(250);
        return;
      }
      const next = this.queuedLine;
      this.queuedLine = null;
      if (next) {
        const waitMore = GLOBAL_COOLDOWN_MS - (performance.now() - this.lastSpokeAtMs);
        if (waitMore > 40) {
          this.queuedLine = next;
          this.scheduleQueueFlush(waitMore);
        } else {
          void this.playLine(next);
        }
      }
    }, delayMs);
  }

  private async playLine(line: VoiceLineDef): Promise<void> {
    const buf = await this.ensureBuffer(line.id);
    if (!buf || beatEngine.isSfxMuted()) return;

    this.isSpeaking = true;
    this.lastSpokeAtMs = performance.now();
    this.lastPlayedIdByCategory.set(line.category, line.id);

    const durMs = Math.max(800, Math.round(buf.duration * 1000));
    this.currentSubtitle = { text: line.text, untilMs: performance.now() + durMs + 250 };

    // Smoothly duck BGM to ~68% while host speaks
    beatEngine.setBgmDucking(true);

    const started = beatEngine.playVoiceBuffer(buf, () => {
      this.isSpeaking = false;
      beatEngine.setBgmDucking(false);
    });

    if (!started) {
      this.isSpeaking = false;
      beatEngine.setBgmDucking(false);
    }
  }
}

export const hostAnnouncer = new HostAnnouncer();
