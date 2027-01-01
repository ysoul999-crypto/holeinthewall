import {
  ActiveSabotage,
  FullGameMode,
  GameSessionResult,
  GameSettings,
  JudgmentGrade,
  OrbItem,
  OrbKind,
  PlayerRoundStats,
  RankGrade,
  SabotageType,
  StageConfig,
} from '../types/game';
import { HoleShape, StageQuestion } from '../levels/types';
import {
  QUESTIONS_PER_STAGE,
  TOTAL_STAGES,
  generateStageDeck,
  getStageConfig,
} from '../levels';
import { fitShapesToPlayerBody } from '../levels/poseBuilder';
import { beatEngine } from '../audio/beatEngine';
import { hostAnnouncer } from '../audio/announcer';
import { MASK_H, MASK_W, visionSegmenter } from '../vision/segmenter';
import {
  StartButtonTarget,
  checkCalibrationReady,
  checkDuoSafeguard,
  checkOrbHits,
  evaluateWallFit,
  isStartButtonTouched,
  rasterizeWallMask,
} from './collision';
import { WallRenderer } from './wallRenderer';
import { unlockStageUpTo } from '../storage/settings';
import { PoseSnapshot, capturePoseSnapshot, getTopFunnySnapshots } from './poseSnapshots';

export type SessionPhase =
  | 'calibrating'
  | 'stage_break'
  | 'wall_countdown'
  | 'playing'
  | 'miss_freeze'
  | 'finished';

export interface HudSnapshot {
  phase: SessionPhase;
  mode: FullGameMode;
  stageCfg: StageConfig;
  questionIndex: number; // 0-based
  totalQuestions: number; // 20 or Infinity
  currentQuestion: StageQuestion | null;
  nextQuestion: StageQuestion | null;
  hideNextPreview: boolean;
  p1: PlayerRoundStats;
  p2: PlayerRoundStats | null;
  p1Name?: string;
  p2Name?: string;
  activeSabotages: ActiveSabotage[];
  lastJudgmentP1: {
    grade: JudgmentGrade;
    fitRate: number;
    pts: number;
    combo: number;
    atMs: number;
  } | null;
  lastJudgmentP2: {
    grade: JudgmentGrade;
    fitRate: number;
    pts: number;
    combo: number;
    atMs: number;
  } | null;
  duoWarning: string | null;
  countdownText: string;
  orbBanner: string | null;
  sabotageBanner: {
    attacker: 'P1' | 'P2';
    target: 'P1' | 'P2';
    effectLabel: string;
  } | null;
  hostSubtitle: string | null;
  stageTopSnapshots: PoseSnapshot[];
}

function createInitialStats(maxHp = 100): PlayerRoundStats {
  return {
    hp: maxHp,
    maxHp,
    score: 0,
    combo: 0,
    maxCombo: 0,
    sabotageEnergy: 0,
    sabotageHits: 0,
    orbSabotageHits: 0,
    perfectCount: 0,
    greatCount: 0,
    goodCount: 0,
    missCount: 0,
    fitRates: [],
  };
}

export function getComboMultiplier(combo: number): number {
  if (combo >= 15) return 2.0;
  if (combo >= 10) return 1.5;
  if (combo >= 5) return 1.2;
  return 1.0;
}

function computeRank(avgFitRate: number): RankGrade {
  if (avgFitRate >= 90) return 'S';
  if (avgFitRate >= 75) return 'A';
  if (avgFitRate >= 60) return 'B';
  return 'C';
}

const SABOTAGE_LABELS: Record<SabotageType, string> = {
  smoke_screen: '🌫️ 煙霧干擾！',
  bomb_attack: '💣 炸彈陷阱！',
  direct_damage: '💥 氣功直擊！-12 HP',
  tight_threshold: '🎯 判定門檻提高！',
};

const STAGE_NEXT_TARGET: StartButtonTarget = {
  nx: 0.84,
  ny: 0.34,
  nr: 0.095,
  label: '下一關',
};

export class GameSession {
  public readonly mode: FullGameMode;
  public readonly isDuo: boolean;
  public readonly isChallenge: boolean;
  public readonly isVersus: boolean;

  private settings: GameSettings;
  private startStage: number;
  private currentStage: number;
  private stageCfg: StageConfig;

  private deck: StageQuestion[] = [];
  private usedCoopIds = new Set<string>();
  private questionIdx = 0;
  private totalCleared = 0;

  private phase: SessionPhase = 'calibrating';
  private calibHoldMs = 0;
  private lastFrameMs = performance.now();
  private countdownTimer = 0;
  private countdownDurationMs = 3200;
  private countdownAudioDone = false;

  private p1: PlayerRoundStats = createInitialStats();
  private p2: PlayerRoundStats | null = null;

  private activeSabotages: ActiveSabotage[] = [];
  private orbs: OrbItem[] = [];
  private orbBanner: { text: string; untilMs: number } | null = null;
  private sabotageBanner: {
    attacker: 'P1' | 'P2';
    target: 'P1' | 'P2';
    effectLabel: string;
    untilMs: number;
  } | null = null;
  private directHitNotice: {
    p1: { damage: number; reason: string; startMs: number; untilMs: number } | null;
    p2: { damage: number; reason: string; startMs: number; untilMs: number } | null;
  } = { p1: null, p2: null };
  private nextOrbShieldBonus = 0;

  private wallSolidMask: Uint8Array | null = null;
  private audienceTriggeredThisWall = false;
  private missCollisionMask: Uint8Array | null = null;
  private allSnapshots: PoseSnapshot[] = [];
  private stageSnapshots: PoseSnapshot[] = [];
  private missFreezeUntilMs = 0;
  private kickPulse = 1.0;
  private screenShakeUntilMs = 0;
  private flashColor: string | null = null;
  private flashUntilMs = 0;
  private lastPreviewMaskVersion = -1;
  private cachedOutlineState: 'safe' | 'warn' | 'danger' = 'safe';

  private lastJudgmentP1: HudSnapshot['lastJudgmentP1'] = null;
  private lastJudgmentP2: HudSnapshot['lastJudgmentP2'] = null;
  private duoWarning: string | null = null;

  private p1Name = '玩家1';
  private p2Name = '玩家2';
  private p1BodyScale = 1.0;
  private p1BottomY = 0.88;
  private p2BodyScale = 1.0;
  private p2BottomY = 0.88;
  private renderer = new WallRenderer();
  private onHudUpdate: (snap: HudSnapshot) => void;
  private onFinish: (res: GameSessionResult) => void;

  constructor(
    mode: FullGameMode,
    startStage: number,
    settings: GameSettings,
    onHudUpdate: (snap: HudSnapshot) => void,
    onFinish: (res: GameSessionResult) => void,
    playerNames?: { p1Name?: string; p2Name?: string },
  ) {
    this.mode = mode;
    this.isDuo = mode.startsWith('duo-');
    this.isChallenge = mode.endsWith('-challenge');
    this.isVersus = mode === 'duo-versus';
    this.startStage = startStage;
    this.currentStage = startStage;
    this.settings = settings;
    this.stageCfg = getStageConfig(startStage);
    this.onHudUpdate = onHudUpdate;
    this.onFinish = onFinish;
    if (playerNames?.p1Name) this.p1Name = playerNames.p1Name.trim() || '玩家1';
    if (playerNames?.p2Name) this.p2Name = playerNames.p2Name.trim() || '玩家2';

    if (this.isVersus) {
      this.p1 = createInitialStats(200);
      this.p2 = createInitialStats(200);
    }

    this.loadDeckForStage(this.currentStage);
    hostAnnouncer.reset();
    hostAnnouncer.preloadAll();
    beatEngine.setStageConfig(this.stageCfg);
    beatEngine.setCallbacks(() => {
      this.kickPulse = 1.045;
    });
    void beatEngine.startThemeMusic();
  }

  public updateSettings(settings: GameSettings): void {
    this.settings = settings;
  }

  public skipCalibration(): void {
    if (this.phase === 'calibrating' || this.phase === 'stage_break') {
      this.beginCountdown();
    }
  }

  private loadDeckForStage(stage: number): void {
    this.currentStage = Math.min(TOTAL_STAGES, stage);
    this.stageCfg = getStageConfig(this.currentStage);
    beatEngine.setStageConfig(this.stageCfg);
    const isCoop = this.mode === 'duo-challenge' || this.mode === 'duo-score';
    if (isCoop && this.usedCoopIds.size >= 30) {
      this.usedCoopIds.clear();
    }
    this.deck = generateStageDeck(this.currentStage, {
      coopMode: isCoop,
      versusMode: this.isVersus,
      count: QUESTIONS_PER_STAGE,
      excludeIds: isCoop ? this.usedCoopIds : undefined,
    });
    if (isCoop) {
      for (const q of this.deck) {
        this.usedCoopIds.add(q.id);
      }
    }
    this.questionIdx = 0;
  }

  private beginCountdown(): void {
    this.stageSnapshots = [];
    beatEngine.stopThemeMusic();
    hostAnnouncer.trigger('ready', { priority: true });
    void beatEngine.startMusic();
    this.beginWallCountdown();
  }

  private beginWallCountdown(): void {
    const q = this.getActiveQuestionWithSabotage();
    if (!q) {
      this.finishSession();
      return;
    }
    this.phase = 'wall_countdown';
    this.countdownTimer = 0;
    this.countdownAudioDone = false;
    // Prepare the upcoming pink wall right away so players can see it waiting during countdown!
    this.renderer.prepareWallTexture(q, this.stageCfg, q.mirrored);
    beatEngine.stopWallCycle();
    this.countdownDurationMs = beatEngine.playMarioKartCountdown(() => {
      this.countdownAudioDone = true;
    });
  }

  private startNextWall(): void {
    const q = this.getActiveQuestionWithSabotage();
    if (!q) {
      this.finishSession();
      return;
    }

    this.phase = 'playing';
    this.missCollisionMask = null;
    this.audienceTriggeredThisWall = false;
    this.nextOrbShieldBonus = 0;
    this.renderer.prepareWallTexture(q, this.stageCfg, q.mirrored);
    this.wallSolidMask = rasterizeWallMask(q.shapes, this.currentStage <= 4 ? 3.0 : 2.5);

    beatEngine.startWallCycle(this.stageCfg.beatsPerWall, 1.0);
    this.spawnOrbsForWall();

    // Host & Stage Intro announcer
    if (this.questionIdx === this.deck.length - 1) {
      hostAnnouncer.trigger('stage_intro', { allowedIds: ['intro_02'] });
    } else if (this.questionIdx === 0 && this.currentStage >= 15) {
      hostAnnouncer.trigger('stage_intro', { allowedIds: ['intro_03'] });
    } else if (this.questionIdx === 0 && this.currentStage >= 2) {
      hostAnnouncer.trigger('stage_intro', { allowedIds: ['intro_01'] });
    } else if (this.questionIdx === 0 || Math.random() < 0.80) {
      hostAnnouncer.trigger('approaching');
    }
  }

  private adaptShapesForSmallRoom(shapes: HoleShape[], maxW = 0.36): HoleShape[] {
    let minX = 1;
    let maxX = 0;
    for (const s of shapes) {
      if (s.type === 'circle') {
        minX = Math.min(minX, s.cx - s.r);
        maxX = Math.max(maxX, s.cx + s.r);
      } else if (s.type === 'ellipse') {
        minX = Math.min(minX, s.cx - s.rx);
        maxX = Math.max(maxX, s.cx + s.rx);
      } else if (s.type === 'capsule') {
        minX = Math.min(minX, s.x1 - s.r, s.x2 - s.r);
        maxX = Math.max(maxX, s.x1 + s.r, s.x2 + s.r);
      } else if (s.type === 'rect') {
        minX = Math.min(minX, s.x);
        maxX = Math.max(maxX, s.x + s.w);
      } else if (s.type === 'polygon') {
        for (const [px] of s.points) {
          minX = Math.min(minX, px);
          maxX = Math.max(maxX, px);
        }
      }
    }
    if (minX > maxX) {
      minX = 0.35;
      maxX = 0.65;
    }
    const cx = (minX + maxX) * 0.5;
    const w = Math.min(maxW, Math.max(0.22, (maxX - minX) * 0.72));
    return [...shapes, { type: 'rect', x: cx - w * 0.5, y: 0.60, w, h: 0.44, rx: 0.04 }];
  }

  private getActiveQuestionWithSabotage(): StageQuestion | null {
    const base = this.deck[this.questionIdx] ?? null;
    if (!base) return null;
    const keepGrounded = this.currentStage <= 6;

    if (this.isVersus && base.p1Shapes && base.p2Shapes) {
      let p1s = fitShapesToPlayerBody(base.p1Shapes, this.p1BodyScale, this.p1BottomY, keepGrounded);
      let p2s = fitShapesToPlayerBody(base.p2Shapes, this.p2BodyScale, this.p2BottomY, keepGrounded);
      if (this.settings.smallRoomMode) {
        p1s = this.adaptShapesForSmallRoom(p1s, 0.28);
        p2s = this.adaptShapesForSmallRoom(p2s, 0.28);
      }
      return { ...base, shapes: [...p1s, ...p2s], p1Shapes: p1s, p2Shapes: p2s };
    }

    let shapes = fitShapesToPlayerBody(base.shapes, this.p1BodyScale, this.p1BottomY, keepGrounded);
    if (this.settings.smallRoomMode) {
      shapes = this.adaptShapesForSmallRoom(shapes, 0.38);
    }
    return { ...base, shapes };
  }

  private measureZoneBody(
    playerMask: Uint8Array,
    xStart: number,
    xEnd: number,
    lmCenterRange?: [number, number],
  ): { bodyScale: number; bottomY: number } {
    // Prefer PoseLandmarker head-to-ankle span so raised hands during calibration don't inflate height
    const lms = visionSegmenter.activeLandmarks;
    if (lms && lms.length > 0) {
      for (const lm of lms) {
        if (!lm || lm.length < 29) continue;
        const cx = 1 - (lm[11].x + lm[12].x) * 0.5;
        if (lmCenterRange && (cx < lmCenterRange[0] || cx > lmCenterRange[1])) continue;
        const headTopY = Math.max(0.04, lm[0].y - 0.06);
        const footBotY = Math.min(0.98, Math.max(lm[27].y, lm[28].y, lm[25].y, lm[26].y) + 0.03);
        const bodyH = Math.max(0.38, footBotY - headTopY);
        return {
          bodyScale: Math.max(0.68, Math.min(1.06, bodyH / 0.72)),
          bottomY: Math.max(0.76, Math.min(0.97, footBotY)),
        };
      }
    }

    // Fallback: measure 10th-percentile top to 98th-percentile bottom from binary mask
    const rowCounts: number[] = [];
    let total = 0;
    for (let y = 0; y < MASK_H; y++) {
      let c = 0;
      const row = y * MASK_W;
      for (let x = xStart; x < xEnd; x++) {
        if (playerMask[row + x] === 1) c++;
      }
      rowCounts.push(c);
      total += c;
    }
    if (total < 150) return { bodyScale: 1.0, bottomY: 0.88 };

    let acc = 0;
    let topRow = 0;
    let botRow = MASK_H - 1;
    for (let y = 0; y < MASK_H; y++) {
      acc += rowCounts[y];
      if (acc >= total * 0.08) {
        topRow = y;
        break;
      }
    }
    acc = 0;
    for (let y = MASK_H - 1; y >= 0; y--) {
      acc += rowCounts[y];
      if (acc >= total * 0.02) {
        botRow = y;
        break;
      }
    }
    const bodyH = Math.max(0.38, (botRow - topRow) / MASK_H);
    const botY = botRow / MASK_H;
    return {
      bodyScale: Math.max(0.68, Math.min(1.06, bodyH / 0.70)),
      bottomY: Math.max(0.76, Math.min(0.97, botY)),
    };
  }

  private calibratePlayerBodySizes(playerMask: Uint8Array): void {
    if (this.isVersus) {
      const m1 = this.measureZoneBody(playerMask, 0, MASK_W / 2, [0, 0.52]);
      const m2 = this.measureZoneBody(playerMask, MASK_W / 2, MASK_W, [0.48, 1.0]);
      this.p1BodyScale = m1.bodyScale;
      this.p1BottomY = m1.bottomY;
      this.p2BodyScale = m2.bodyScale;
      this.p2BottomY = m2.bottomY;
    } else {
      const m = this.measureZoneBody(playerMask, 0, MASK_W);
      this.p1BodyScale = m.bodyScale;
      this.p1BottomY = m.bottomY;
    }
  }

  private spawnOrbsForWall(): void {
    this.orbs = [];

    // Spawn Bomb Traps on victim's side if bomb_attack sabotage is active (works on any stage!)
    if (this.isVersus) {
      for (const side of ['p1', 'p2'] as const) {
        const hasBomb = this.activeSabotages.some((s) => s.target === side && s.type === 'bomb_attack');
        if (!hasBomb) continue;
        for (let i = 0; i < 2; i++) {
          const nx = side === 'p1' ? 0.10 + Math.random() * 0.28 : 0.62 + Math.random() * 0.28;
          const ny = 0.26 + Math.random() * 0.46;
          this.orbs.push({
            id: `bomb_${side}_${Date.now()}_${i}`,
            kind: 'bomb_trap',
            nx,
            ny,
            nr: 0.085,
            spawnScale: 0.20 + i * 0.08,
            expireScale: 0.94,
            hit: false,
          });
        }
      }
    }

    if (this.currentStage < this.settings.orbStartStage) return;

    const count = Math.random() < 0.55 ? 2 : 1;
    for (let i = 0; i < count; i++) {
      let nx = 0.2 + Math.random() * 0.6;
      if (this.isVersus) {
        nx = i === 0 ? 0.14 + Math.random() * 0.24 : 0.62 + Math.random() * 0.24;
      }
      const ny = 0.24 + Math.random() * 0.45;
      let kind: OrbKind = 'gold_bonus';
      if (this.isVersus) {
        kind = Math.random() < this.settings.decoyOrbRate ? 'red_decoy' : 'purple_sabotage';
      } else {
        kind = Math.random() < 0.4 ? 'green_shield' : 'gold_bonus';
      }
      this.orbs.push({
        id: `orb_${Date.now()}_${i}`,
        kind,
        nx,
        ny,
        nr: 0.075,
        spawnScale: 0.25 + i * 0.08,
        expireScale: 0.80,
        hit: false,
      });
    }
  }

  public tick(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    nextCanvas: HTMLCanvasElement | null,
    nowMs: number,
  ): void {
    const dtMs = Math.min(100, nowMs - this.lastFrameMs);
    this.lastFrameMs = nowMs;

    // Decay kick pulse smoothly
    this.kickPulse += (1.0 - this.kickPulse) * 0.18;

    // Smart MediaPipe throttling: full speed near wall impact, ~26fps during active play, ~12fps during breaks
    let maskIntervalMs = 36;
    if (this.phase === 'playing') {
      const { scale } = beatEngine.getWallProgress();
      maskIntervalMs = scale >= 0.90 ? 0 : 36;
    } else if (this.phase === 'stage_break' || this.phase === 'wall_countdown') {
      maskIntervalMs = 85;
    } else if (this.phase === 'miss_freeze') {
      maskIntervalMs = 150;
    }
    visionSegmenter.updateMask(nowMs, this.isDuo, maskIntervalMs);
    const playerMask = visionSegmenter.mask;

    // Draw mirrored camera feed at 80% visibility
    this.drawCameraBackground(ctx, canvasW, canvasH);

    // Draw Brain Wall TV studio environment (yellow transparent runway, PLAY AREA, spotlights)
    this.renderer.renderStudioEnvironment(
      ctx,
      canvasW,
      canvasH,
      nowMs,
      this.stageCfg.accentColor,
      this.kickPulse,
      this.isDuo,
    );

    // Subtle cinematic stage vignette (deepens with final-sprint tension!)
    let vignetteTension = 0;
    if (this.phase === 'playing') {
      const { scale } = beatEngine.getWallProgress();
      vignetteTension = Math.max(0, Math.min(1, (scale - 0.70) / 0.30));
    } else if (this.phase === 'miss_freeze') {
      vignetteTension = 0.7;
    }
    this.renderer.renderStageVignette(ctx, canvasW, canvasH, vignetteTension, nowMs);

    // Compute real-time player outline danger state
    let outlineState: 'safe' | 'warn' | 'danger' = 'safe';
    if (this.phase === 'miss_freeze') {
      outlineState = 'danger';
    } else if (this.phase === 'playing' && this.wallSolidMask) {
      const { scale } = beatEngine.getWallProgress();

      // Trigger background audience cheering or urgent reaction mid-wall (scale ~ 0.48..0.68)
      if (!this.audienceTriggeredThisWall && scale >= 0.48 && scale <= 0.68 && this.wallSolidMask) {
        this.audienceTriggeredThisWall = true;
        if (Math.random() < 0.85) {
          const liveFit = evaluateWallFit(playerMask, this.wallSolidMask, {
            thresholdShift: this.stageCfg.thresholdShift,
            leniencyOffset: this.settings.leniencyOffset,
          });
          const urgentIds = ['aud_06', 'aud_07', 'aud_09', 'aud_13'];
          const cheerIds = [
            'aud_01',
            'aud_02',
            'aud_03',
            'aud_04',
            'aud_05',
            'aud_08',
            'aud_10',
            'aud_11',
            'aud_12',
            'aud_14',
            'aud_15',
            'aud_16',
          ];
          hostAnnouncer.trigger('audience', {
            allowedIds: liveFit.grade === 'MISS' ? urgentIds : cheerIds,
          });
        }
      }
      if (scale >= 0.68) {
        if (visionSegmenter.maskVersion !== this.lastPreviewMaskVersion) {
          this.lastPreviewMaskVersion = visionSegmenter.maskVersion;
          const previewFit = evaluateWallFit(playerMask, this.wallSolidMask, {
            thresholdShift: this.stageCfg.thresholdShift,
            leniencyOffset: this.settings.leniencyOffset,
            orbShieldBonus: this.nextOrbShieldBonus,
          });
          if (previewFit.grade === 'MISS') this.cachedOutlineState = 'danger';
          else if (previewFit.grade === 'GOOD') this.cachedOutlineState = 'warn';
          else this.cachedOutlineState = 'safe';
        }
        outlineState = this.cachedOutlineState;
      }
    }
    this.renderer.renderPlayerOutline(ctx, canvasW, canvasH, playerMask, outlineState);

    // Decaying screen shake transform during MISS freeze
    ctx.save();
    if (nowMs < this.screenShakeUntilMs) {
      const t = (this.screenShakeUntilMs - nowMs) / 550;
      const mag = 16 * t * t;
      ctx.translate(
        Math.sin(nowMs * 0.09) * mag + (Math.random() - 0.5) * mag * 0.5,
        Math.cos(nowMs * 0.11) * mag + (Math.random() - 0.5) * mag * 0.5,
      );
    }

    if (this.phase === 'calibrating') {
      const calib = checkCalibrationReady(playerMask, this.isDuo, this.settings.smallRoomMode);
      if (calib.ready) {
        this.calibHoldMs += dtMs;
        if (this.calibHoldMs >= 1600) {
          this.calibratePlayerBodySizes(playerMask);
          this.beginCountdown();
        }
      } else {
        this.calibHoldMs = Math.max(0, this.calibHoldMs - dtMs * 0.4);
      }
      this.renderer.renderCalibrationGuides(
        ctx,
        canvasW,
        canvasH,
        this.isDuo,
        this.calibHoldMs / 1600,
        `${this.stageCfg.title} — ${calib.hint}`,
        calib.targets,
        calib.hits,
      );
    } else if (this.phase === 'stage_break') {
      const touched = isStartButtonTouched(playerMask, STAGE_NEXT_TARGET);
      if (touched) {
        this.calibHoldMs += dtMs;
        if (this.calibHoldMs >= 3000) {
          this.beginCountdown();
        }
      } else {
        this.calibHoldMs = Math.max(0, this.calibHoldMs - dtMs * 0.6);
      }
      this.renderer.renderStageBreakCircle(
        ctx,
        canvasW,
        canvasH,
        this.stageCfg.stage,
        STAGE_NEXT_TARGET,
        touched,
        this.calibHoldMs / 3000,
      );
    } else if (this.phase === 'wall_countdown') {
      this.countdownTimer += dtMs;
      // Match Mario Kart race-start cadence (~0.95s per beep: 3 -> 2 -> 1 -> GO!)
      const beatMs = 950;
      const step = Math.min(3, Math.floor(this.countdownTimer / beatMs));
      const digitProgress = Math.min(1, (this.countdownTimer % beatMs) / beatMs);
      const digitText = step < 3 ? String(3 - step) : 'GO!';
      const subLabel = `${Math.min(QUESTIONS_PER_STAGE, this.questionIdx + 1)} / ${QUESTIONS_PER_STAGE}`;

      // Show the upcoming pink wall waiting right inside the back gate (scale 0.20 -> t=0)
      this.renderer.renderApproachingWall(
        ctx,
        canvasW,
        canvasH,
        0.20,
        this.kickPulse,
        this.stageCfg.accentColor,
        false,
        this.isDuo,
      );

      this.renderer.renderZoomCountdown(
        ctx,
        canvasW,
        canvasH,
        digitText,
        digitProgress,
        subLabel,
      );

      if (this.isVersus && this.activeSabotages.length > 0) {
        for (const side of ['p1', 'p2'] as const) {
          const labels = Array.from(
            new Set(
              this.activeSabotages
                .filter((s) => s.target === side)
                .map((s) => SABOTAGE_LABELS[s.type]),
            ),
          );
          if (labels.length > 0) {
            this.renderer.renderVictimSabotageWarning(ctx, canvasW, canvasH, side, labels, nowMs);
          }
        }
      }

      if (this.countdownAudioDone || this.countdownTimer >= this.countdownDurationMs + 300) {
        this.startNextWall();
      }
    } else if (this.phase === 'playing') {
      if (this.isDuo) {
        this.duoWarning = checkDuoSafeguard(playerMask).warning;
      }

      const { scale } = beatEngine.getWallProgress();

      // Trigger background audience cheering or urgent reaction mid-wall (scale ~ 0.48..0.68)
      if (!this.audienceTriggeredThisWall && scale >= 0.48 && scale <= 0.68 && this.wallSolidMask) {
        this.audienceTriggeredThisWall = true;
        if (Math.random() < 0.85) {
          const liveFit = evaluateWallFit(playerMask, this.wallSolidMask, {
            thresholdShift: this.stageCfg.thresholdShift,
            leniencyOffset: this.settings.leniencyOffset,
          });
          const urgentIds = ['aud_06', 'aud_07', 'aud_09', 'aud_13'];
          const cheerIds = [
            'aud_01',
            'aud_02',
            'aud_03',
            'aud_04',
            'aud_05',
            'aud_08',
            'aud_10',
            'aud_11',
            'aud_12',
            'aud_14',
            'aud_15',
            'aud_16',
          ];
          hostAnnouncer.trigger('audience', {
            allowedIds: liveFit.grade === 'MISS' ? urgentIds : cheerIds,
          });
        }
      }

      // Check Orb & Bomb hits while scale in [0.20, 0.94]
      if (scale >= 0.20 && scale <= 0.94 && this.orbs.length > 0) {
        const hits = checkOrbHits(playerMask, this.orbs, scale, nowMs);
        for (const orb of hits) {
          this.handleOrbHit(orb, canvasW, canvasH, nowMs);
        }
      }

      // Render approaching stone wall (clamp at 1.0 so bottom edge never overshoots past screen)
      const isAtImpact = scale >= 0.99;
      this.renderer.renderApproachingWall(
        ctx,
        canvasW,
        canvasH,
        isAtImpact ? 1.0 : Math.min(1.0, scale),
        this.kickPulse,
        this.stageCfg.accentColor,
        false,
        this.isDuo,
      );

      // Render active orbs & bomb traps in front of approaching wall
      this.renderer.renderOrbs(ctx, canvasW, canvasH, this.orbs, scale, nowMs);

      // Render Duo Versus smoke_screen & Chinese victim attack warning
      if (this.isVersus && this.activeSabotages.length > 0) {
        for (const side of ['p1', 'p2'] as const) {
          const sideSabs = this.activeSabotages.filter((s) => s.target === side);
          if (sideSabs.some((s) => s.type === 'smoke_screen')) {
            this.renderer.renderSmokeScreen(ctx, canvasW, canvasH, side, nowMs, scale);
          }
          if (scale < 0.62 && sideSabs.length > 0) {
            const labels = Array.from(new Set(sideSabs.map((s) => SABOTAGE_LABELS[s.type])));
            this.renderer.renderVictimSabotageWarning(ctx, canvasW, canvasH, side, labels, nowMs);
          }
        }
      }

      // Judge at the exact moment the wall bottom touches the bottom of the screen
      if (isAtImpact) {
        this.judgeCurrentWall(canvasW, canvasH, nowMs);
      }
    } else if (this.phase === 'miss_freeze') {
      this.renderer.renderApproachingWall(
        ctx,
        canvasW,
        canvasH,
        1.0,
        1.0,
        '#ef4444',
        true,
        this.isDuo,
      );
      if (this.missCollisionMask) {
        this.renderer.renderCollisionOverlay(ctx, canvasW, canvasH, this.missCollisionMask);
      }
      if (nowMs >= this.missFreezeUntilMs) {
        this.advanceAfterWall();
      }
    }

    // Particles, shockwaves, Ki beam attacks & screen-edge flash overlay
    this.renderer.updateAndDrawParticles(ctx);
    this.renderer.updateAndDrawKiBeams(ctx, canvasW, canvasH, nowMs);

    // Show flashy Arcade HP-loss popup on the victim's half when sabotaged
    if (this.isVersus) {
      for (const side of ['p1', 'p2'] as const) {
        const notice = this.directHitNotice[side];
        if (notice && nowMs < notice.untilMs) {
          this.renderer.renderArcadeDamagePopup(
            ctx,
            canvasW,
            canvasH,
            side,
            notice.damage,
            notice.reason,
            notice.startMs,
            notice.untilMs,
            nowMs,
          );
        }
      }
    }

    if (this.flashColor && nowMs < this.flashUntilMs) {
      const alpha = 0.42 * ((this.flashUntilMs - nowMs) / 320);
      ctx.save();
      const grad = ctx.createRadialGradient(
        canvasW * 0.5,
        canvasH * 0.5,
        canvasW * 0.25,
        canvasW * 0.5,
        canvasH * 0.5,
        canvasW * 0.72,
      );
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, this.flashColor);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvasW, canvasH);
      ctx.restore();
    }

    ctx.restore(); // end screen shake

    // Update NEXT preview thumbnail
    if (nextCanvas) {
      const nextQ = this.deck[this.questionIdx + 1] ?? null;
      const { scale } = beatEngine.getWallProgress();

      // Trigger background audience cheering or urgent reaction mid-wall (scale ~ 0.48..0.68)
      if (!this.audienceTriggeredThisWall && scale >= 0.48 && scale <= 0.68 && this.wallSolidMask) {
        this.audienceTriggeredThisWall = true;
        if (Math.random() < 0.85) {
          const liveFit = evaluateWallFit(playerMask, this.wallSolidMask, {
            thresholdShift: this.stageCfg.thresholdShift,
            leniencyOffset: this.settings.leniencyOffset,
          });
          const urgentIds = ['aud_06', 'aud_07', 'aud_09', 'aud_13'];
          const cheerIds = [
            'aud_01',
            'aud_02',
            'aud_03',
            'aud_04',
            'aud_05',
            'aud_08',
            'aud_10',
            'aud_11',
            'aud_12',
            'aud_14',
            'aud_15',
            'aud_16',
          ];
          hostAnnouncer.trigger('audience', {
            allowedIds: liveFit.grade === 'MISS' ? urgentIds : cheerIds,
          });
        }
      }
      this.renderer.renderNextPreview(
        nextCanvas,
        nextQ,
        this.stageCfg.accentColor,
      );
    }

    // Emit HUD snapshot
    this.emitHudSnapshot(nowMs);
  }

  private drawCameraBackground(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
  ): void {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvasW, canvasH);

    const video = visionSegmenter.getVideoElement();
    if (!visionSegmenter.isDemoMode() && video && video.readyState >= 2) {
      ctx.save();
      ctx.globalAlpha = 0.82; // 75%-85% visibility for clear limb tracking
      // Mirror horizontally
      ctx.translate(canvasW, 0);
      ctx.scale(-1, 1);
      // Cover-fit 16:9
      const vw = video.videoWidth || 1280;
      const vh = video.videoHeight || 720;
      const scale = Math.max(canvasW / vw, canvasH / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      ctx.drawImage(video, (canvasW - dw) / 2, (canvasH - dh) / 2, dw, dh);
      ctx.restore();
    } else {
      // Demo mode: render crisp cyan silhouette from 256x144 mask
      ctx.save();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
      const cellW = canvasW / MASK_W;
      const cellH = canvasH / 144;
      const mask = visionSegmenter.mask;
      for (let y = 0; y < 144; y++) {
        const row = y * MASK_W;
        for (let x = 0; x < MASK_W; x++) {
          if (mask[row + x] === 1) {
            ctx.fillRect(x * cellW, y * cellH, cellW + 0.5, cellH + 0.5);
          }
        }
      }
      ctx.restore();
    }

    // Subtle zone divider in Duo modes
    if (this.isDuo) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 10]);
      ctx.beginPath();
      ctx.moveTo(canvasW / 2, 0);
      ctx.lineTo(canvasW / 2, canvasH);
      ctx.stroke();
      ctx.restore();
    }
  }

  private handleOrbHit(orb: OrbItem, canvasW: number, canvasH: number, nowMs: number): void {
    beatEngine.playOrbSfx(orb.kind);
    const px = orb.nx * canvasW;
    const py = orb.ny * canvasH;

    if (orb.kind === 'gold_bonus') {
      this.p1.score += 300;
      this.p1.combo += 1;
      this.p1.maxCombo = Math.max(this.p1.maxCombo, this.p1.combo);
      this.renderer.spawnParticles(px, py, 18, ['#fbbf24', '#fef08a', '#ffffff'], 6);
      this.orbBanner = { text: '★ 金色加分球 +300 & Combo +1!', untilMs: nowMs + 1400 };
    } else if (orb.kind === 'green_shield') {
      this.p1.hp = Math.min(this.p1.maxHp, this.p1.hp + 5);
      this.nextOrbShieldBonus += 4;
      this.renderer.spawnParticles(px, py, 18, ['#22c55e', '#86efac', '#ffffff'], 6);
      this.orbBanner = { text: '🛡️ 綠色護盾球 +5 HP & 本題容錯 +4%!', untilMs: nowMs + 1400 };
    } else if (orb.kind === 'purple_sabotage' && this.isVersus && this.p2) {
      const hitByP1 = orb.nx < 0.5;
      const attacker = hitByP1 ? this.p1 : this.p2;
      const targetSide = hitByP1 ? 'p2' : 'p1';
      attacker.orbSabotageHits += 1;
      attacker.sabotageEnergy = Math.min(100, attacker.sabotageEnergy + 40);
      this.triggerRandomSabotage(attacker, targetSide, canvasW, canvasH, nowMs);
      this.renderer.spawnParticles(px, py, 22, ['#a855f7', '#22d3ee', '#ffffff'], 7, 'star');
      this.orbBanner = {
        text: `⚡ ${hitByP1 ? 'P1' : 'P2'} 觸碰干擾球命中對手！`,
        untilMs: nowMs + 1500,
      };
    } else if (orb.kind === 'bomb_trap') {
      const hitByP1 = orb.nx < 0.5;
      const victimSide: 'p1' | 'p2' = hitByP1 ? 'p1' : 'p2';
      const attackerLabel = hitByP1 ? 'P2' : 'P1';
      const victim = this.isVersus && this.p2 ? (hitByP1 ? this.p1 : this.p2) : this.p1;
      const victimLabel = this.isVersus && this.p2 ? (hitByP1 ? 'P1' : 'P2') : '玩家';
      victim.hp = Math.max(0, victim.hp - 15);
      victim.combo = 0;
      this.screenShakeUntilMs = nowMs + 420;
      this.renderer.spawnShockwave(px, py, Math.min(canvasW, canvasH) * 0.34, '#ef4444');
      this.renderer.spawnParticles(px, py, 28, ['#ef4444', '#f97316', '#fde047', '#1e293b'], 9, 'star');
      beatEngine.playJudgmentSfx('MISS', 0);
      this.orbBanner = { text: `💥 ${victimLabel} 誤觸炸彈！-15 HP`, untilMs: nowMs + 1600 };
      if (this.isVersus) {
        this.directHitNotice[victimSide] = {
          damage: 15,
          reason: `💣 中了 ${attackerLabel} 的炸彈陷阱！`,
          startMs: nowMs,
          untilMs: nowMs + 2400,
        };
      }
      if (victim.hp <= 0) {
        this.finishSession();
      }
    } else if (orb.kind === 'red_decoy') {
      if (this.isVersus && this.p2) {
        const hitByP1 = orb.nx < 0.5;
        const victim = hitByP1 ? this.p1 : this.p2;
        victim.combo = 0;
        victim.score = Math.max(0, victim.score - 250);
      } else {
        this.p1.combo = 0;
        this.p1.score = Math.max(0, this.p1.score - 250);
      }
      this.renderer.spawnParticles(px, py, 16, ['#ef4444', '#fca5a5'], 6);
      this.orbBanner = { text: '✕ 誤觸紅色誘餌球！Combo 歸零', untilMs: nowMs + 1400 };
    }
  }

  private triggerRandomSabotage(
    attacker: PlayerRoundStats,
    target: 'p1' | 'p2',
    _canvasW: number,
    _canvasH: number,
    nowMs: number,
  ): void {
    const types: SabotageType[] = ['smoke_screen', 'bomb_attack', 'direct_damage', 'tight_threshold'];
    const type = types[Math.floor(Math.random() * types.length)];
    attacker.sabotageHits += 1;
    beatEngine.triggerSabotageSweep();
    const playedKiSfx = beatEngine.playKiAttackSfx();
    if (!playedKiSfx) {
      hostAnnouncer.trigger('sabotage', { priority: true });
    }

    const attackerLabel: 'P1' | 'P2' = target === 'p2' ? 'P1' : 'P2';
    const targetLabel: 'P1' | 'P2' = target === 'p1' ? 'P1' : 'P2';
    const effectLabel = SABOTAGE_LABELS[type];

    this.sabotageBanner = {
      attacker: attackerLabel,
      target: targetLabel,
      effectLabel,
      untilMs: nowMs + 2200,
    };

    // Launch Dragon Ball Kamehameha-style Ki Beam from attacker to target!
    const fromSide: 'p1' | 'p2' = target === 'p2' ? 'p1' : 'p2';
    this.renderer.spawnKiBeam(fromSide, target, nowMs);

    if (type === 'direct_damage' && this.p2) {
      const victim = target === 'p1' ? this.p1 : this.p2;
      const dmg = this.currentStage >= 8 ? 15 : 12;
      victim.hp = Math.max(0, victim.hp - dmg);
      this.screenShakeUntilMs = nowMs + 380;
      beatEngine.playJudgmentSfx('MISS', 0);
      this.directHitNotice[target] = {
        damage: dmg,
        reason: `⚡ 被 ${attackerLabel} 氣功直擊陷害！`,
        startMs: nowMs,
        untilMs: nowMs + 2400,
      };
      if (victim.hp <= 0) {
        this.finishSession();
      }
      return;
    }

    this.activeSabotages.push({
      target,
      type,
      label: `${attackerLabel} ➔ ${targetLabel}：${effectLabel}`,
      remainingWalls: this.currentStage >= 8 ? 2 : 1,
      intensity: this.currentStage >= 7 ? 1.3 : 1.0,
      skipNextDecrement: true,
    });
  }

  private judgeCurrentWall(canvasW: number, canvasH: number, nowMs: number): void {
    beatEngine.stopWallCycle();
    if (!this.wallSolidMask) return;

    const playerMask = visionSegmenter.mask;

    if (this.isVersus && this.p2) {
      const p1Tight = this.activeSabotages.some(
        (s) => s.target === 'p1' && s.type === 'tight_threshold',
      )
        ? 5
        : 0;
      const p2Tight = this.activeSabotages.some(
        (s) => s.target === 'p2' && s.type === 'tight_threshold',
      )
        ? 5
        : 0;

      const resP1 = evaluateWallFit(playerMask, this.wallSolidMask, {
        xStart: 0,
        xEnd: MASK_W / 2,
        thresholdShift: this.stageCfg.thresholdShift + p1Tight,
        leniencyOffset: this.settings.leniencyOffset,
      });
      const resP2 = evaluateWallFit(playerMask, this.wallSolidMask, {
        xStart: MASK_W / 2,
        xEnd: MASK_W,
        thresholdShift: this.stageCfg.thresholdShift + p2Tight,
        leniencyOffset: this.settings.leniencyOffset,
      });

      const pts1 = this.applyStats(this.p1, resP1.grade, resP1.fitRate, true);
      const pts2 = this.applyStats(this.p2, resP2.grade, resP2.fitRate, true);

      // Charge sabotage energy on PERFECT
      if (resP1.grade === 'PERFECT') {
        this.p1.sabotageEnergy += 35;
        if (this.p1.sabotageEnergy >= 100) {
          this.p1.sabotageEnergy -= 100;
          this.triggerRandomSabotage(this.p1, 'p2', canvasW, canvasH, nowMs);
        }
      }
      if (resP2.grade === 'PERFECT') {
        this.p2.sabotageEnergy += 35;
        if (this.p2.sabotageEnergy >= 100) {
          this.p2.sabotageEnergy -= 100;
          this.triggerRandomSabotage(this.p2, 'p1', canvasW, canvasH, nowMs);
        }
      }

      this.lastJudgmentP1 = {
        grade: resP1.grade,
        fitRate: resP1.fitRate,
        pts: pts1,
        combo: this.p1.combo,
        atMs: nowMs,
      };
      this.lastJudgmentP2 = {
        grade: resP2.grade,
        fitRate: resP2.fitRate,
        pts: pts2,
        combo: this.p2.combo,
        atMs: nowMs,
      };

      const qName = this.deck[this.questionIdx]?.name ?? '對戰姿勢';
      const snap = capturePoseSnapshot(
        visionSegmenter.getVideoElement(),
        visionSegmenter.isDemoMode(),
        playerMask,
        qName,
        resP1.grade === 'MISS' || resP2.grade === 'MISS' ? 'MISS' : resP1.grade,
        (resP1.fitRate + resP2.fitRate) * 0.5,
      );
      this.stageSnapshots.push(snap);
      if (this.stageSnapshots.length > 6) {
        this.stageSnapshots = getTopFunnySnapshots(this.stageSnapshots, 6);
      }
      this.allSnapshots.push(snap);
      if (this.allSnapshots.length > 8) {
        this.allSnapshots = getTopFunnySnapshots(this.allSnapshots, 8);
      }

      const anyMiss = resP1.grade === 'MISS' || resP2.grade === 'MISS';
      const bestCombo = Math.max(this.p1.combo, this.p2.combo);
      beatEngine.playJudgmentSfx(
        anyMiss ? 'MISS' : resP1.grade === 'PERFECT' || resP2.grade === 'PERFECT' ? 'PERFECT' : 'GREAT',
        bestCombo,
      );

      if (anyMiss) {
        hostAnnouncer.trigger('miss', { priority: true });
        const merged = new Uint8Array(MASK_W * 144);
        for (let i = 0; i < merged.length; i++) {
          merged[i] = resP1.collisionMask[i] | resP2.collisionMask[i];
        }
        this.enterMissFreeze(merged, canvasW, canvasH, nowMs);
      } else {
        if (resP1.grade === 'PERFECT' || resP2.grade === 'PERFECT') {
          if (bestCombo >= 5 && (bestCombo % 5 === 0 || Math.random() < 0.65)) {
            hostAnnouncer.trigger('combo', { priority: true });
          } else {
            hostAnnouncer.trigger('perfect');
          }
        } else {
          hostAnnouncer.trigger('safe');
        }
        this.triggerSuccessFX(resP1.grade, canvasW, canvasH, nowMs);
        this.advanceAfterWall();
      }
      return;
    }

    // Solo or Duo Coop
    const res = evaluateWallFit(playerMask, this.wallSolidMask, {
      thresholdShift: this.stageCfg.thresholdShift,
      leniencyOffset: this.settings.leniencyOffset,
      orbShieldBonus: this.nextOrbShieldBonus,
    });

    const pts = this.applyStats(this.p1, res.grade, res.fitRate, this.isChallenge);
    this.lastJudgmentP1 = {
      grade: res.grade,
      fitRate: res.fitRate,
      pts,
      combo: this.p1.combo,
      atMs: nowMs,
    };
    const qName = this.deck[this.questionIdx]?.name ?? '姿勢挑戰';
    const snap = capturePoseSnapshot(
      visionSegmenter.getVideoElement(),
      visionSegmenter.isDemoMode(),
      playerMask,
      qName,
      res.grade,
      res.fitRate,
    );
    this.stageSnapshots.push(snap);
    if (this.stageSnapshots.length > 6) {
      this.stageSnapshots = getTopFunnySnapshots(this.stageSnapshots, 6);
    }
    this.allSnapshots.push(snap);
    if (this.allSnapshots.length > 8) {
      this.allSnapshots = getTopFunnySnapshots(this.allSnapshots, 8);
    }
    beatEngine.playJudgmentSfx(res.grade, this.p1.combo);

    if (res.grade === 'MISS') {
      hostAnnouncer.trigger('miss', { priority: true });
      this.enterMissFreeze(res.collisionMask, canvasW, canvasH, nowMs);
    } else {
      if (res.grade === 'PERFECT') {
        if (this.p1.combo >= 5 && (this.p1.combo % 5 === 0 || Math.random() < 0.65)) {
          hostAnnouncer.trigger('combo', { priority: true });
        } else {
          hostAnnouncer.trigger('perfect');
        }
      } else {
        hostAnnouncer.trigger('safe');
      }
      this.triggerSuccessFX(res.grade, canvasW, canvasH, nowMs);
      this.advanceAfterWall();
    }
  }

  private applyStats(
    stats: PlayerRoundStats,
    grade: JudgmentGrade,
    fitRate: number,
    useHp: boolean,
  ): number {
    stats.fitRates.push(fitRate);
    let basePts = 0;
    if (grade === 'PERFECT') {
      stats.perfectCount++;
      stats.combo++;
      basePts = 1000;
      if (useHp) stats.hp = Math.min(stats.maxHp, stats.hp + 6);
    } else if (grade === 'GREAT') {
      stats.greatCount++;
      stats.combo++;
      basePts = 700;
    } else if (grade === 'GOOD') {
      stats.goodCount++;
      stats.combo++;
      basePts = 400;
      if (useHp) stats.hp = Math.max(0, stats.hp - 3);
    } else {
      stats.missCount++;
      stats.combo = 0;
      if (useHp) stats.hp = Math.max(0, stats.hp - 18);
    }
    stats.maxCombo = Math.max(stats.maxCombo, stats.combo);
    const pts = Math.round(basePts * getComboMultiplier(stats.combo));
    stats.score += pts;
    return pts;
  }

  private enterMissFreeze(
    collisionMask: Uint8Array,
    canvasW: number,
    canvasH: number,
    nowMs: number,
  ): void {
    this.phase = 'miss_freeze';
    this.missCollisionMask = collisionMask;
    this.missFreezeUntilMs = nowMs + 1200; // 1.2s freeze frame
    this.screenShakeUntilMs = nowMs + 550;
    this.flashColor = '#ef4444';
    this.flashUntilMs = nowMs + 340;
    this.renderer.spawnShockwave(canvasW * 0.5, canvasH * 0.5, canvasW * 0.55, '#ef4444');
    // Falling pink-wall & stone debris chunks
    this.renderer.spawnParticles(
      canvasW * 0.5,
      canvasH * 0.5,
      38,
      ['#f472b6', '#e15b86', '#94a3b8', '#ef4444', '#fbcfe8'],
      10,
      'debris',
    );
    // Pool water splash particles!
    this.renderer.spawnParticles(
      canvasW * 0.5,
      canvasH * 0.86,
      40,
      ['#22d3ee', '#a5f3fc', '#ffffff', '#06b6d4'],
      10,
      'splash',
    );
  }

  private triggerSuccessFX(
    grade: JudgmentGrade,
    canvasW: number,
    canvasH: number,
    nowMs: number,
  ): void {
    if (grade === 'PERFECT') {
      this.flashColor = '#fbbf24';
      this.flashUntilMs = nowMs + 320;
      this.renderer.spawnShockwave(canvasW * 0.5, canvasH * 0.5, canvasW * 0.65, '#fde047');
      this.renderer.spawnParticles(
        canvasW * 0.5,
        canvasH * 0.48,
        32,
        ['#fde047', '#fbbf24', '#fef08a', '#ffffff'],
        9.5,
        'star',
      );
    } else if (grade === 'GREAT') {
      this.renderer.spawnShockwave(canvasW * 0.5, canvasH * 0.5, canvasW * 0.48, '#4ade80');
      this.renderer.spawnParticles(
        canvasW * 0.5,
        canvasH * 0.48,
        20,
        ['#4ade80', '#bbf7d0', '#ffffff'],
        7,
        'star',
      );
    }
  }

  private advanceAfterWall(): void {
    this.totalCleared++;

    // Decrement sabotage durations (skip the wall on which the sabotage was just triggered)
    this.activeSabotages = this.activeSabotages
      .map((s) =>
        s.skipNextDecrement
          ? { ...s, skipNextDecrement: false }
          : { ...s, remainingWalls: s.remainingWalls - 1 },
      )
      .filter((s) => s.remainingWalls > 0);

    // Check HP KO in Challenge or Versus
    if (this.isChallenge && this.p1.hp <= 0) {
      this.finishSession();
      return;
    }
    if (this.isVersus && this.p2 && (this.p1.hp <= 0 || this.p2.hp <= 0)) {
      this.finishSession();
      return;
    }

    this.questionIdx++;

    if (this.questionIdx >= this.deck.length) {
      if (this.isChallenge || this.isVersus) {
        // Endless / Versus progression: enter inter-stage rest & ready break until HP reaches 0!
        const nextStage = Math.min(TOTAL_STAGES, this.currentStage + 1);
        beatEngine.stopWallCycle();
        beatEngine.stopMusic();
        this.loadDeckForStage(nextStage);
        this.phase = 'stage_break';
        this.calibHoldMs = 0;
        void beatEngine.startThemeMusic();
      } else {
        this.finishSession();
      }
      return;
    }

    // Fast rhythm-game flow: go straight into next wall without repeating 4s countdown!
    this.startNextWall();
  }

  private finishSession(): void {
    this.phase = 'finished';
    beatEngine.stopWallCycle();
    beatEngine.stopMusic();

    const avgFit =
      this.p1.fitRates.length > 0
        ? this.p1.fitRates.reduce((a, b) => a + b, 0) / this.p1.fitRates.length
        : 0;
    const rank = computeRank(avgFit);
    if (rank === 'S' || rank === 'A') {
      hostAnnouncer.trigger('result_good', { priority: true });
    } else {
      hostAnnouncer.trigger('result_bad', { priority: true });
    }

    let unlockedNextStage: number | null = null;
    if (!this.isChallenge && !this.isVersus && (rank === 'S' || rank === 'A' || rank === 'B')) {
      if (this.startStage < TOTAL_STAGES) {
        unlockStageUpTo(this.startStage + 1);
        unlockedNextStage = this.startStage + 1;
      }
    }

    let winner: 'P1' | 'P2' | 'DRAW' | undefined;
    if (this.isVersus && this.p2) {
      if (this.p1.hp > this.p2.hp) winner = 'P1';
      else if (this.p2.hp > this.p1.hp) winner = 'P2';
      else winner = this.p1.score >= this.p2.score ? 'P1' : 'P2';
      if (this.p1.hp === this.p2.hp && this.p1.score === this.p2.score) winner = 'DRAW';
    }

    this.onFinish({
      mode: this.mode,
      stage: this.startStage,
      highestStageReached: this.currentStage,
      questionsCleared: this.totalCleared,
      totalQuestions: this.isChallenge || this.isVersus ? this.totalCleared : this.deck.length,
      score: this.p1.score,
      maxCombo: this.p1.maxCombo,
      avgFitRate: avgFit,
      rank,
      unlockedNextStage,
      winner,
      p1Name: this.isVersus ? this.p1Name : undefined,
      p2Name: this.isVersus ? this.p2Name : undefined,
      p1Stats: this.p1,
      p2Stats: this.p2 ?? undefined,
      topSnapshots: getTopFunnySnapshots(this.allSnapshots, 5),
    });
  }

  private emitHudSnapshot(nowMs: number): void {
    const step = Math.min(2, Math.floor(this.countdownTimer / 1000));

    this.onHudUpdate({
      phase: this.phase,
      mode: this.mode,
      stageCfg: this.stageCfg,
      questionIndex: this.questionIdx,
      totalQuestions: this.isChallenge ? Infinity : this.deck.length,
      currentQuestion: this.deck[this.questionIdx] ?? null,
      nextQuestion: this.deck[this.questionIdx + 1] ?? null,
      hideNextPreview: false,
      p1: { ...this.p1 },
      p2: this.p2 ? { ...this.p2 } : null,
      p1Name: this.isVersus ? this.p1Name : undefined,
      p2Name: this.isVersus ? this.p2Name : undefined,
      activeSabotages: [...this.activeSabotages],
      lastJudgmentP1: this.lastJudgmentP1,
      lastJudgmentP2: this.lastJudgmentP2,
      duoWarning: this.duoWarning,
      countdownText: this.phase === 'wall_countdown' ? String(3 - step) : '',
      orbBanner: this.orbBanner && nowMs < this.orbBanner.untilMs ? this.orbBanner.text : null,
      sabotageBanner:
        this.sabotageBanner && nowMs < this.sabotageBanner.untilMs
          ? {
              attacker: this.sabotageBanner.attacker,
              target: this.sabotageBanner.target,
              effectLabel: this.sabotageBanner.effectLabel,
            }
          : null,
      hostSubtitle: hostAnnouncer.getSubtitle(nowMs),
      stageTopSnapshots:
        this.phase === 'stage_break' ? getTopFunnySnapshots(this.stageSnapshots, 5) : [],
    });
  }

  public dispose(): void {
    hostAnnouncer.reset();
    beatEngine.stopWallCycle();
    beatEngine.stopMusic();
  }
}
