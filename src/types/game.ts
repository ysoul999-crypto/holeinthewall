export type PlayerMode = 'solo' | 'duo';

export type SubMode = 'challenge' | 'score' | 'versus';

export type FullGameMode =
  | 'solo-challenge'
  | 'solo-score'
  | 'duo-challenge'
  | 'duo-versus'
  | 'duo-score';

export type JudgmentGrade = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS';

export type RankGrade = 'S' | 'A' | 'B' | 'C';

export type SabotageType = 'smoke_screen' | 'bomb_attack' | 'direct_damage' | 'tight_threshold';

export interface ActiveSabotage {
  target: 'p1' | 'p2';
  type: SabotageType;
  label: string;
  remainingWalls: number;
  intensity: number; // 1.0 - 1.5 based on stage
  skipNextDecrement?: boolean;
}

export type OrbKind = 'gold_bonus' | 'green_shield' | 'purple_sabotage' | 'red_decoy' | 'bomb_trap';

export interface OrbItem {
  id: string;
  kind: OrbKind;
  /** Normalized coordinates [0..1] in mirrored canvas space */
  nx: number;
  ny: number;
  /** Normalized radius relative to height */
  nr: number;
  /** Scale window when orb spawns and disappears */
  spawnScale: number;
  expireScale: number;
  hit: boolean;
  hitAtMs?: number;
  ownerZone?: 'p1' | 'p2' | 'any';
}

export interface GameSettings {
  bgmVolume: number; // 0..1
  sfxVolume: number; // 0..1
  bgmMuted: boolean;
  sfxMuted: boolean;
  unlockAllStages: boolean;
  /** Fit rate threshold offset in percentage points: e.g. -3 (strict), 0 (normal), +4 (relaxed), +8 (party) */
  leniencyOffset: number;
  /** Stage number when Bonus/Sabotage Orbs start appearing (default 5, tunable to 4) */
  orbStartStage: 4 | 5;
  /** Red decoy orb probability in Versus mode: 0 (off), 0.25 (normal), 0.45 (chaotic) */
  decoyOrbRate: number;
  /** Use MediaPipe PoseLandmarker multi-pose tracking to ignore background passersby (default true) */
  usePoseTracking: boolean;
  /** Small living room mode: upper-body calibration & wider grounded lower-body holes (default false) */
  smallRoomMode: boolean;
  lastSoloName: string;
  lastDuoName: string;
  lastVersusP1Name: string;
  lastVersusP2Name: string;
}

export interface StageConfig {
  stage: number; // 1..8
  title: string;
  subtitle: string;
  bpm: number;
  beatsPerWall: number; // 8 for stages 1-5, 6 for stages 6-8
  /** Base threshold adjustment for late stages (e.g. stage 7 & 8 slightly tighter) */
  thresholdShift: number;
  /** Rough chiseled edge amplitude (higher in Stage 1) */
  chiselRoughness: number;
  /** Primary wall tint */
  wallTint: string;
  accentColor: string;
  /** Synth timbre preset */
  synthStyle: 'warm' | 'funk' | 'electro' | 'acid' | 'party' | 'mirror' | 'turbo' | 'boss';
}

export interface PlayerRoundStats {
  hp: number;
  maxHp: number;
  score: number;
  combo: number;
  maxCombo: number;
  sabotageEnergy: number; // 0..100
  sabotageHits: number;
  orbSabotageHits: number;
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  missCount: number;
  fitRates: number[];
}

export interface GameSessionResult {
  mode: FullGameMode;
  stage: number; // Starting stage (or selected stage for score/versus)
  highestStageReached: number;
  questionsCleared: number;
  totalQuestions: number; // 20 for score/versus, Infinity/actual for challenge
  score: number;
  maxCombo: number;
  avgFitRate: number;
  rank: RankGrade;
  unlockedNextStage: number | null;
  // Duo versus specifics
  winner?: 'P1' | 'P2' | 'DRAW';
  p1Name?: string;
  p2Name?: string;
  p1Stats?: PlayerRoundStats;
  p2Stats?: PlayerRoundStats;
  /** Top 5 funniest/weirdest pose snapshots captured during gameplay */
  topSnapshots?: Array<{
    dataUrl: string;
    poseName: string;
    grade: JudgmentGrade;
    fitRate: number;
    comedyScore: number;
    funnyBadge: string;
  }>;
}
