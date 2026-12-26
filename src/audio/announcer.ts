import { beatEngine } from './beatEngine';

export type AnnouncerCategory =
  | 'approaching'
  | 'perfect'
  | 'miss'
  | 'combo'
  | 'audience'
  | 'safe'
  | 'sabotage'
  | 'stage_intro'
  | 'ready'
  | 'result_good'
  | 'result_bad'
  | (string & {});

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

  { id: 'aud_01', category: 'audience', text: '堅持下去！你一定能做到！' },
  { id: 'aud_02', category: 'audience', text: '堅持下去！' },
  { id: 'aud_03', category: 'audience', text: '上啊！上啊！上啊！！' },
  { id: 'aud_04', category: 'audience', text: '太棒了！繼續加油！' },
  { id: 'aud_05', category: 'audience', text: '很好就是這樣！' },
  { id: 'aud_06', category: 'audience', text: '！？' },
  { id: 'aud_07', category: 'audience', text: '！？' },
  { id: 'aud_08', category: 'audience', text: '加油！' },
  { id: 'aud_09', category: 'audience', text: '調整姿勢啊！' },
  { id: 'aud_10', category: 'audience', text: 'FIGHT!' },
  { id: 'aud_11', category: 'audience', text: '你可以的！絕對沒問題！' },
  { id: 'aud_12', category: 'audience', text: '喔喔！衝啊！！' },
  { id: 'aud_13', category: 'audience', text: '不妙啦！牆壁衝過來啦！！' },
  { id: 'aud_14', category: 'audience', text: '好！就這樣直接穿過去！！' },
  { id: 'aud_15', category: 'audience', text: '撐住啊！就差一點了！！' },
  { id: 'aud_16', category: 'audience', text: '太讚啦！真的超強的！！' },

  { id: 'safe_01', category: 'safe', text: '好險！驚險擦邊過關！！' },
  { id: 'safe_02', category: 'safe', text: '喔喔！？勉強鑽過去啦！' },
  { id: 'safe_03', category: 'safe', text: '閃得漂亮！好險過關！' },

  { id: 'sab_01', category: 'sabotage', text: '哇！干擾時間到啦！！' },
  { id: 'sab_02', category: 'sabotage', text: '喂！這太犯規了吧！？' },
  { id: 'sab_03', category: 'sabotage', text: '加速啦！快讓對手撞牆！' },
  { id: 'sab_04', category: 'sabotage', text: '哇啊！太壞心了吧！！' },

  { id: 'intro_01', category: 'stage_intro', text: '來囉下一關！從這裡開始變快囉！' },
  { id: 'intro_02', category: 'stage_intro', text: '最後一題！拿出氣勢衝啊！' },
  { id: 'intro_03', category: 'stage_intro', text: '終於來到魔王關！做好心理準備吧！！' },

  { id: 'ready_01', category: 'ready', text: '全員就位！準備好了嗎！？' },
  { id: 'ready_02', category: 'ready', text: '好！站得超標準！' },

  { id: 'res_01', category: 'result_good', text: '太精彩了！！完美通關！！' },
  { id: 'res_02', category: 'result_good', text: '太棒了！刷新紀錄啦！！' },
  { id: 'res_03', category: 'result_bad', text: '真可惜！撞牆出局啦！！' },
  { id: 'res_04', category: 'result_bad', text: '再來一次！雪恥復仇吧！' },
];

const GLOBAL_COOLDOWN_MS = 1000;

export class HostAnnouncer {
  private buffers = new Map<string, AudioBuffer>();
  private loadingPromises = new Map<string, Promise<AudioBuffer | null>>();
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

  private ensureBuffer(id: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(id);
    if (cached) return Promise.resolve(cached);
    const inFlight = this.loadingPromises.get(id);
    if (inFlight) return inFlight;

    const url = VOICE_URL_BY_ID.get(id);
    if (!url) return Promise.resolve(null);

    const promise = (async () => {
      try {
        const buf = await beatEngine.decodeAudioUrl(url);
        if (buf) this.buffers.set(id, buf);
        return buf;
      } finally {
        this.loadingPromises.delete(id);
      }
    })();
    this.loadingPromises.set(id, promise);
    return promise;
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
  public trigger(
    category: AnnouncerCategory,
    options: { priority?: boolean; allowedIds?: string[] } = {},
  ): void {
    if (beatEngine.isSfxMuted()) return;
    let pool = VOICE_CATALOG.filter((l) => l.category === category && VOICE_URL_BY_ID.has(l.id));
    if (options.allowedIds && options.allowedIds.length > 0) {
      const idSet = new Set(options.allowedIds);
      const filtered = pool.filter((l) => idSet.has(l.id));
      if (filtered.length > 0) pool = filtered;
    }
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
    if (beatEngine.isSfxMuted()) return;
    const buf = await this.ensureBuffer(line.id);
    if (beatEngine.isSfxMuted()) return;

    this.isSpeaking = true;
    this.lastSpokeAtMs = performance.now();
    this.lastPlayedIdByCategory.set(line.category, line.id);

    // Smoothly duck BGM while host speaks
    beatEngine.setBgmDucking(true);

    if (buf) {
      const durMs = Math.max(800, Math.round(buf.duration * 1000));
      this.currentSubtitle = { text: line.text, untilMs: performance.now() + durMs + 250 };
      const started = beatEngine.playVoiceBuffer(buf, () => {
        this.isSpeaking = false;
        beatEngine.setBgmDucking(false);
      });
      if (!started) {
        this.isSpeaking = false;
        beatEngine.setBgmDucking(false);
      }
      return;
    }

    // HTMLAudioElement fallback
    const url = VOICE_URL_BY_ID.get(line.id);
    if (!url) {
      this.isSpeaking = false;
      beatEngine.setBgmDucking(false);
      return;
    }
    this.currentSubtitle = { text: line.text, untilMs: performance.now() + 2000 };
    const audio = new Audio(url);
    audio.onended = () => {
      this.isSpeaking = false;
      beatEngine.setBgmDucking(false);
    };
    void audio.play().catch(() => {
      this.isSpeaking = false;
      beatEngine.setBgmDucking(false);
    });
  }
}

export const hostAnnouncer = new HostAnnouncer();
