import { GameSettings } from '../types/game';

const SETTINGS_KEY = 'hitw_party_settings_v1';
const UNLOCKED_KEY = 'hitw_party_unlocked_stage_v1';

const DEFAULT_SETTINGS: GameSettings = {
  bgmVolume: 0.7,
  sfxVolume: 0.85,
  bgmMuted: false,
  sfxMuted: false,
  unlockAllStages: false,
  leniencyOffset: 0,
  orbStartStage: 5,
  decoyOrbRate: 0.25,
  usePoseTracking: true,
  smallRoomMode: false,
  lastSoloName: '玩家1',
  lastDuoName: 'P1 & P2',
  lastVersusP1Name: '玩家1',
  lastVersusP2Name: '玩家2',
};

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore quota errors
  }
}

export function getUnlockedStage(settings: GameSettings): number {
  if (settings.unlockAllStages) return 16;
  try {
    const val = Number(localStorage.getItem(UNLOCKED_KEY) ?? '1');
    return Math.max(1, Math.min(16, Number.isFinite(val) ? val : 1));
  } catch {
    return 1;
  }
}

export function unlockStageUpTo(stage: number): number {
  const clamped = Math.max(1, Math.min(16, stage));
  try {
    const cur = Number(localStorage.getItem(UNLOCKED_KEY) ?? '1');
    const next = Math.max(Number.isFinite(cur) ? cur : 1, clamped);
    localStorage.setItem(UNLOCKED_KEY, String(next));
    return next;
  } catch {
    return clamped;
  }
}
