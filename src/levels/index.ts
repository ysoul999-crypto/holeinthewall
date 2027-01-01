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
  { stage: 1, title: 'Stage 1・原始石器破牆', subtitle: '粗糙鑿石門洞，輕鬆暖身', bpm: 100, beatsPerWall: 8, thresholdShift: -5, chiselRoughness: 2.2, wallTint: '#e15b86', accentColor: '#38bdf8', synthStyle: 'warm' },
  { stage: 2, title: 'Stage 2・萌寵動物模仿秀', subtitle: '企鵝、鴨子、金雞獨立', bpm: 104, beatsPerWall: 8, thresholdShift: -4, chiselRoughness: 2.0, wallTint: '#e15b86', accentColor: '#22d3ee', synthStyle: 'warm' },
  { stage: 3, title: 'Stage 3・日綜經典《脳カベ》', subtitle: '側面鞠躬＋90度彎腰L門洞', bpm: 108, beatsPerWall: 8, thresholdShift: -3, chiselRoughness: 1.25, wallTint: '#e15b86', accentColor: '#4ade80', synthStyle: 'funk' },
  { stage: 4, title: 'Stage 4・瘋狂一族爆笑崩壞', subtitle: '抱頭尖叫、猩猩捶胸、怪叔叔', bpm: 112, beatsPerWall: 8, thresholdShift: -2, chiselRoughness: 1.2, wallTint: '#e15b86', accentColor: '#34d399', synthStyle: 'funk' },
  { stage: 5, title: 'Stage 5・奧運運動選手', subtitle: '弓箭步、滑雪俯衝、舉重挺舉', bpm: 116, beatsPerWall: 8, thresholdShift: -1, chiselRoughness: 1.1, wallTint: '#e15b86', accentColor: '#a78bfa', synthStyle: 'electro' },
  { stage: 6, title: 'Stage 6・熱血動漫經典', subtitle: '龜派氣功、火影跑、七龍珠合體', bpm: 120, beatsPerWall: 8, thresholdShift: -1, chiselRoughness: 1.05, wallTint: '#e15b86', accentColor: '#c084fc', synthStyle: 'electro' },
  { stage: 7, title: 'Stage 7・功夫武林大會', subtitle: '白鶴亮翅、相撲四股踏、螳螂拳', bpm: 124, beatsPerWall: 6, thresholdShift: 0, chiselRoughness: 1.0, wallTint: '#e15b86', accentColor: '#fbbf24', synthStyle: 'acid' },
  { stage: 8, title: 'Stage 8・特攝英雄變身', subtitle: '奧特曼光線、騎士變身、美少女', bpm: 128, beatsPerWall: 6, thresholdShift: 0, chiselRoughness: 1.0, wallTint: '#e15b86', accentColor: '#f59e0b', synthStyle: 'acid' },
  { stage: 9, title: 'Stage 9・迪斯可復古舞廳', subtitle: '週六夜狂熱、DJ搓碟、S型擺拍', bpm: 132, beatsPerWall: 6, thresholdShift: 0, chiselRoughness: 1.0, wallTint: '#e15b86', accentColor: '#f472b6', synthStyle: 'party' },
  { stage: 10, title: 'Stage 10・街舞 B-Boy 競技', subtitle: '單手 Freeze、機械舞、嘻哈定格', bpm: 136, beatsPerWall: 6, thresholdShift: 0, chiselRoughness: 1.0, wallTint: '#e15b86', accentColor: '#ec4899', synthStyle: 'party' },
  { stage: 11, title: 'Stage 11・鏡像迷宮幻影', subtitle: '左右隨機鏡像＋斜切雷射閃避', bpm: 140, beatsPerWall: 6, thresholdShift: 1, chiselRoughness: 0.95, wallTint: '#e15b86', accentColor: '#22d3ee', synthStyle: 'mirror' },
  { stage: 12, title: 'Stage 12・雜技馬戲團', subtitle: '燕子平衡、芭蕾墊腳、哥薩克踢', bpm: 144, beatsPerWall: 6, thresholdShift: 1, chiselRoughness: 0.95, wallTint: '#facc15', accentColor: '#06b6d4', synthStyle: 'mirror' },
  { stage: 13, title: 'Stage 13・鬼屋大驚嚇', subtitle: '木乃伊、幽靈斜飛、蜘蛛人低伏', bpm: 148, beatsPerWall: 5, thresholdShift: 1, chiselRoughness: 0.9, wallTint: '#facc15', accentColor: '#fb923c', synthStyle: 'turbo' },
  { stage: 14, title: 'Stage 14・網路迷因大亂鬥', subtitle: '科目三、閃身步、狗熊哆嗦毛、KPOP', bpm: 152, beatsPerWall: 5, thresholdShift: 2, chiselRoughness: 0.9, wallTint: '#facc15', accentColor: '#f97316', synthStyle: 'turbo' },
  { stage: 15, title: 'Stage 15・極限體能王', subtitle: '4 拍極速窄洞＋連環深蹲踢', bpm: 156, beatsPerWall: 4, thresholdShift: 2, chiselRoughness: 0.9, wallTint: '#facc15', accentColor: '#f87171', synthStyle: 'boss' },
  { stage: 16, title: 'Stage 16・最終綜藝大魔王', subtitle: '162 BPM 全主題地獄混搭', bpm: 162, beatsPerWall: 4, thresholdShift: 2, chiselRoughness: 0.9, wallTint: '#facc15', accentColor: '#ef4444', synthStyle: 'boss' },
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
  12: STAGE_6_POSES.slice(10, 22),
  13: STAGE_7_POSES.slice(0, 10),
  14: STAGE_7_POSES.slice(10, 20),
  15: [...STAGE_8_POSES.slice(0, 10), ...STAGE_8_POSES.slice(22, 24), STAGE_8_POSES[26], STAGE_8_POSES[28]],
  16: [...STAGE_8_POSES.slice(10, 22), ...STAGE_8_POSES.slice(24, 26), STAGE_8_POSES[27], STAGE_8_POSES[29]],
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
  options: { coopMode?: boolean; versusMode?: boolean; count?: number; excludeIds?: Set<string> } = {},
): StageQuestion[] {
  const count = options.count ?? QUESTIONS_PER_STAGE;
  if (options.coopMode) {
    const exclude = options.excludeIds;
    const fresh = exclude ? COOP_POSES.filter((p) => !exclude.has(p.id)) : COOP_POSES;
    const picked = buildShuffledDeck(fresh, Math.min(count, fresh.length));
    if (picked.length < count) {
      const pickedIds = new Set(picked.map((p) => p.id));
      const refill = buildShuffledDeck(
        COOP_POSES.filter((p) => !pickedIds.has(p.id)),
        count - picked.length,
      );
      picked.push(...refill);
    }
    return picked.map(coopPoseToQuestion);
  }
  const bank = STAGE_BANKS[Math.max(1, Math.min(TOTAL_STAGES, stage))] ?? STAGE_BANKS[1];
  return buildShuffledDeck(bank, count).map((p) =>
    poseToQuestion(p, false, Boolean(options.versusMode)),
  );
}
