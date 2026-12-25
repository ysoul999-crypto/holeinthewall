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

export const STAGE_CONFIGS: StageConfig[] = [
  {
    stage: 1,
    title: 'Stage 1・破牆暖身',
    subtitle: '粗糙鑿石破洞，輕鬆暖身',
    bpm: 100,
    beatsPerWall: 8,
    thresholdShift: -4, // Stage 1 highest tolerance
    chiselRoughness: 2.2,
    wallTint: '#94a3b8',
    accentColor: '#38bdf8',
    synthStyle: 'warm',
  },
  {
    stage: 2,
    title: 'Stage 2・輪廓初現',
    subtitle: '基礎剪影＋搞笑暖身動作',
    bpm: 108,
    beatsPerWall: 8,
    thresholdShift: -2,
    chiselRoughness: 1.25,
    wallTint: '#9ca3af',
    accentColor: '#4ade80',
    synthStyle: 'funk',
  },
  {
    stage: 3,
    title: 'Stage 3・節奏律動',
    subtitle: '非對稱與微蹲律動',
    bpm: 116,
    beatsPerWall: 8,
    thresholdShift: 0,
    chiselRoughness: 1.1,
    wallTint: '#8b95a5',
    accentColor: '#a78bfa',
    synthStyle: 'electro',
  },
  {
    stage: 4,
    title: 'Stage 4・體能挑戰',
    subtitle: '搞笑跨步與深蹲組合',
    bpm: 124,
    beatsPerWall: 8,
    thresholdShift: 0,
    chiselRoughness: 1.0,
    wallTint: '#7e8896',
    accentColor: '#fbbf24',
    synthStyle: 'acid',
  },
  {
    stage: 5,
    title: 'Stage 5・派對狂歡',
    subtitle: '複合姿勢＋觸碰球登場',
    bpm: 130,
    beatsPerWall: 8,
    thresholdShift: 0,
    chiselRoughness: 1.0,
    wallTint: '#86909e',
    accentColor: '#f472b6',
    synthStyle: 'party',
  },
  {
    stage: 6,
    title: 'Stage 6・鏡像迷宮',
    subtitle: '6 拍快節奏＋斜切鏡像',
    bpm: 136,
    beatsPerWall: 6,
    thresholdShift: 1,
    chiselRoughness: 0.95,
    wallTint: '#7a8494',
    accentColor: '#22d3ee',
    synthStyle: 'mirror',
  },
  {
    stage: 7,
    title: 'Stage 7・疾速連擊',
    subtitle: '洞口收窄＋判定微幅上調',
    bpm: 142,
    beatsPerWall: 6,
    thresholdShift: 2,
    chiselRoughness: 0.9,
    wallTint: '#737d8c',
    accentColor: '#fb923c',
    synthStyle: 'turbo',
  },
  {
    stage: 8,
    title: 'Stage 8・極限魔王',
    subtitle: '148 BPM 高難度搞笑混搭',
    bpm: 148,
    beatsPerWall: 6,
    thresholdShift: 3,
    chiselRoughness: 0.9,
    wallTint: '#6c7584',
    accentColor: '#ef4444',
    synthStyle: 'boss',
  },
];

const STAGE_BANKS: Record<number, PoseDef[]> = {
  1: STAGE_1_POSES,
  2: STAGE_2_POSES,
  3: STAGE_3_POSES,
  4: STAGE_4_POSES,
  5: STAGE_5_POSES,
  6: STAGE_6_POSES,
  7: STAGE_7_POSES,
  8: STAGE_8_POSES,
};

export function getStageConfig(stage: number): StageConfig {
  const clamped = Math.max(1, Math.min(8, stage));
  return STAGE_CONFIGS[clamped - 1];
}

/**
 * Generates a 20-question non-repeating deck for a given stage.
 */
export function generateStageDeck(
  stage: number,
  options: { coopMode?: boolean; versusMode?: boolean; count?: number } = {},
): StageQuestion[] {
  const count = options.count ?? 20;
  if (options.coopMode) {
    const eligible = COOP_POSES.filter((p) => p.minStage <= Math.max(1, stage));
    const pool = eligible.length >= count ? eligible : COOP_POSES;
    return buildShuffledDeck(pool, count).map(coopPoseToQuestion);
  }
  const bank = STAGE_BANKS[Math.max(1, Math.min(8, stage))] ?? STAGE_1_POSES;
  return buildShuffledDeck(bank, count).map((p) =>
    poseToQuestion(p, false, Boolean(options.versusMode)),
  );
}
