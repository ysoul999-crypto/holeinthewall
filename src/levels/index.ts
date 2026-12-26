import { StageConfig } from '../types/game';
import { PoseDef, StageQuestion } from './types';
import { buildShuffledDeck, poseToQuestion, coopPoseToQuestion } from './poseBuilder';
import { STAGE_1_POSES } from './stage1';
import { STAGE_2_POSES } from './stage2';
import { STAGE_3_POSES } from './stage3';
import { STAGE_4_POSES } from './stage4';
import { STAGE_5_POSES } from './stage5';
import { STAGE_6_POSES } from './stage6';
import { STAGE_7_POSES } from './stage7';
import { STAGE_8_POSES } from './stage8';
import { COOP_POSES } from './coopPoses';

export const TOTAL_STAGES = 16;
export const QUESTIONS_PER_STAGE = 10;

export const STAGE_CONFIGS: StageConfig[] = [
  { stage: 1, title: 'Stage 1・破牆暖身 A', subtitle: '粗糙鑿石破洞，輕鬆暖身', bpm: 100, beatsPerWall: 8, thresholdShift: -5, chiselRoughness: 2.2, wallTint: '#e15b86', accentColor: '#38bdf8', synthStyle: 'warm' },
  { stage: 2, title: 'Stage 2・破牆暖身 B', subtitle: '岩洞進階暖身', bpm: 104, beatsPerWall: 8, thresholdShift: -4, chiselRoughness: 2.0, wallTint: '#e15b86', accentColor: '#22d3ee', synthStyle: 'warm' },
  { stage: 3, title: 'Stage 3・輪廓初現 A', subtitle: '基礎剪影＋搞笑動作', bpm: 108, beatsPerWall: 8, thresholdShift: -3, chiselRoughness: 1.25, wallTint: '#e15b86', accentColor: '#4ade80', synthStyle: 'funk' },
  { stage: 4, title: 'Stage 4・輪廓初現 B', subtitle: '搞笑剪影連發', bpm: 112, beatsPerWall: 8, thresholdShift: -2, chiselRoughness: 1.2, wallTint: '#e15b86', accentColor: '#34d399', synthStyle: 'funk' },
  { stage: 5, title: 'Stage 5・節奏律動 A', subtitle: '非對稱微蹲律動', bpm: 116, beatsPerWall: 8, thresholdShift: -1, chiselRoughness: 1.1, wallTint: '#e15b86', accentColor: '#a78bfa', synthStyle: 'electro' },
  { stage: 6, title: 'Stage 6・節奏律動 B', subtitle: '律動進階＋觸碰球登場', bpm: 120, beatsPerWall: 8, thresholdShift: -1, chiselRoughness: 1.05, wallTint: '#e15b86', accentColor: '#c084fc', synthStyle: 'electro' },
  { stage: 7, title: 'Stage 7・體能挑戰 A', subtitle: '6 拍節奏加速！', bpm: 124, beatsPerWall: 6, thresholdShift: 0, chiselRoughness: 1.0, wallTint: '#e15b86', accentColor: '#fbbf24', synthStyle: 'acid' },
  { stage: 8, title: 'Stage 8・體能挑戰 B', subtitle: '深蹲＋高踢極限', bpm: 128, beatsPerWall: 6, thresholdShift: 0, chiselRoughness: 1.0, wallTint: '#e15b86', accentColor: '#f59e0b', synthStyle: 'acid' },
  { stage: 9, title: 'Stage 9・派對狂歡 A', subtitle: '複合姿勢狂歡', bpm: 132, beatsPerWall: 6, thresholdShift: 0, chiselRoughness: 1.0, wallTint: '#e15b86', accentColor: '#f472b6', synthStyle: 'party' },
  { stage: 10, title: 'Stage 10・派對狂歡 B', subtitle: '派對高潮連擊', bpm: 136, beatsPerWall: 6, thresholdShift: 0, chiselRoughness: 1.0, wallTint: '#e15b86', accentColor: '#ec4899', synthStyle: 'party' },
  { stage: 11, title: 'Stage 11・鏡像迷宮 A', subtitle: '斜切＋左右鏡像變化', bpm: 140, beatsPerWall: 6, thresholdShift: 1, chiselRoughness: 0.95, wallTint: '#e15b86', accentColor: '#22d3ee', synthStyle: 'mirror' },
  { stage: 12, title: 'Stage 12・鏡像迷宮 B', subtitle: '左右鏡像極速閃躲', bpm: 144, beatsPerWall: 6, thresholdShift: 1, chiselRoughness: 0.95, wallTint: '#e15b86', accentColor: '#06b6d4', synthStyle: 'mirror' },
  { stage: 13, title: 'Stage 13・疾速連擊 A', subtitle: '5 拍疾速＋洞口收窄', bpm: 148, beatsPerWall: 5, thresholdShift: 1, chiselRoughness: 0.9, wallTint: '#e15b86', accentColor: '#fb923c', synthStyle: 'turbo' },
  { stage: 14, title: 'Stage 14・疾速連擊 B', subtitle: '極速反應考驗', bpm: 152, beatsPerWall: 5, thresholdShift: 2, chiselRoughness: 0.9, wallTint: '#e15b86', accentColor: '#f97316', synthStyle: 'turbo' },
  { stage: 15, title: 'Stage 15・極限魔王 A', subtitle: '4 拍魔王混搭前哨戰', bpm: 156, beatsPerWall: 4, thresholdShift: 2, chiselRoughness: 0.9, wallTint: '#e15b86', accentColor: '#f87171', synthStyle: 'boss' },
  { stage: 16, title: 'Stage 16・極限魔王 B', subtitle: '162 BPM 終極破壁王', bpm: 162, beatsPerWall: 4, thresholdShift: 2, chiselRoughness: 0.9, wallTint: '#e15b86', accentColor: '#ef4444', synthStyle: 'boss' },
];

const STAGE_BANKS: Record<number, PoseDef[]> = {
  1: STAGE_1_POSES.slice(0, 10),
  2: STAGE_1_POSES.slice(10, 20),
  3: STAGE_2_POSES.slice(0, 10),
  4: STAGE_2_POSES.slice(10, 20),
  5: STAGE_3_POSES.slice(0, 10),
  6: STAGE_3_POSES.slice(10, 20),
  7: STAGE_4_POSES.slice(0, 10),
  8: STAGE_4_POSES.slice(10, 20),
  9: STAGE_5_POSES.slice(0, 10),
  10: STAGE_5_POSES.slice(10, 20),
  11: STAGE_6_POSES.slice(0, 10),
  12: STAGE_6_POSES.slice(10, 20),
  13: STAGE_7_POSES.slice(0, 10),
  14: STAGE_7_POSES.slice(10, 20),
  15: STAGE_8_POSES.slice(0, 10),
  16: STAGE_8_POSES.slice(10, 20),
};

export function getStageConfig(stage: number): StageConfig {
  const clamped = Math.max(1, Math.min(TOTAL_STAGES, stage));
  return STAGE_CONFIGS[clamped - 1];
}

/**
 * Generates a 10-question non-repeating deck for a given stage (1..16).
 */
export function generateStageDeck(
  stage: number,
  options: { coopMode?: boolean; versusMode?: boolean; count?: number } = {},
): StageQuestion[] {
  const count = options.count ?? QUESTIONS_PER_STAGE;
  if (options.coopMode) {
    const eligible = COOP_POSES.filter((p) => p.minStage <= Math.max(1, Math.ceil(stage / 2)));
    const pool = eligible.length >= count ? eligible : COOP_POSES;
    return buildShuffledDeck(pool, count).map(coopPoseToQuestion);
  }
  const bank = STAGE_BANKS[Math.max(1, Math.min(TOTAL_STAGES, stage))] ?? STAGE_BANKS[1];
  return buildShuffledDeck(bank, count).map((p) =>
    poseToQuestion(p, false, Boolean(options.versusMode)),
  );
}
