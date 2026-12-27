import { JudgmentGrade } from '../types/game';
import { MASK_W, MASK_H } from '../vision/segmenter';

export interface PoseSnapshot {
  dataUrl: string;
  poseName: string;
  grade: JudgmentGrade;
  fitRate: number;
  comedyScore: number;
  funnyBadge: string;
}

const snapCanvas = document.createElement('canvas');
snapCanvas.width = 640;
snapCanvas.height = 360;
const snapCtx = snapCanvas.getContext('2d')!;

/**
 * Computes a "weirdness / comedy" score from the 256x144 segmentation mask
 * (asymmetry, wide limb spread, low squat contortion, plus dramatic MISS/PERFECT bonus).
 */
function scorePoseWeirdness(
  playerMask: Uint8Array,
  grade: JudgmentGrade,
): { score: number; badge: string } {
  let total = 0;
  let leftMass = 0;
  let rightMass = 0;
  let sumY = 0;
  let minX = MASK_W;
  let maxX = 0;
  let minY = MASK_H;
  let maxY = 0;

  for (let y = 0; y < MASK_H; y++) {
    const row = y * MASK_W;
    for (let x = 0; x < MASK_W; x++) {
      if (playerMask[row + x] !== 1) continue;
      total++;
      sumY += y;
      if (x < MASK_W / 2) leftMass++;
      else rightMass++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (total < 60) {
    return { score: grade === 'MISS' ? 40 : 10, badge: '👻 神秘消失瞬間' };
  }

  const asym = Math.abs(leftMass - rightMass) / total; // 0..1
  const spreadW = (maxX - minX) / MASK_W; // 0..1
  const avgY = sumY / total / MASK_H; // ~0.45 standing, ~0.68 deep squat
  const squatFactor = Math.max(0, (avgY - 0.48) * 3.0);

  let score = asym * 45 + spreadW * 35 + squatFactor * 30;
  if (grade === 'MISS') score += 32;
  else if (grade === 'PERFECT') score += 14;

  let badge = '🤪 綜藝奇葩瞬間';
  if (grade === 'MISS') badge = '💥 爆笑撞牆瞬間';
  else if (squatFactor > 0.35) badge = '🐸 極限深蹲怪';
  else if (asym > 0.32) badge = '🤸 奇葩歪斜王';
  else if (spreadW > 0.48) badge = '🦅 張牙舞爪大師';
  else if (grade === 'PERFECT') badge = '🏆 神級完美定格';

  return { score, badge };
}

/**
 * Captures a 320x180 mirrored snapshot of the player at the instant the wall passes.
 */
export function capturePoseSnapshot(
  video: HTMLVideoElement | null,
  isDemoMode: boolean,
  playerMask: Uint8Array,
  poseName: string,
  grade: JudgmentGrade,
  fitRate: number,
): PoseSnapshot {
  const w = snapCanvas.width;
  const h = snapCanvas.height;
  snapCtx.fillStyle = '#0f172a';
  snapCtx.fillRect(0, 0, w, h);

  if (!isDemoMode && video && video.readyState >= 2) {
    snapCtx.save();
    snapCtx.translate(w, 0);
    snapCtx.scale(-1, 1);
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const sc = Math.max(w / vw, h / vh);
    const dw = vw * sc;
    const dh = vh * sc;
    snapCtx.drawImage(video, (w - dw) / 2, (h - dh) / 2, dw, dh);
    snapCtx.restore();
  } else {
    // Demo mode silhouette snapshot
    snapCtx.fillStyle = '#38bdf8';
    const cw = w / MASK_W;
    const ch = h / MASK_H;
    for (let y = 0; y < MASK_H; y++) {
      const row = y * MASK_W;
      for (let x = 0; x < MASK_W; x++) {
        if (playerMask[row + x] === 1) {
          snapCtx.fillRect(x * cw, y * ch, cw + 0.5, ch + 0.5);
        }
      }
    }
  }

  const { score, badge } = scorePoseWeirdness(playerMask, grade);
  const dataUrl = snapCanvas.toDataURL('image/jpeg', 0.78);

  return {
    dataUrl,
    poseName,
    grade,
    fitRate,
    comedyScore: score,
    funnyBadge: badge,
  };
}

/**
 * Returns the Top 5 funniest/weirdest pose snapshots sorted by comedyScore descending.
 */
export function getTopFunnySnapshots(snapshots: PoseSnapshot[], limit = 5): PoseSnapshot[] {
  return [...snapshots]
    .sort((a, b) => b.comedyScore - a.comedyScore)
    .slice(0, limit);
}
