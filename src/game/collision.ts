import { JudgmentGrade, OrbItem } from '../types/game';
import { HoleShape } from '../levels/types';
import { drawHoleShapes } from '../levels/poseBuilder';
import { MASK_W, MASK_H } from '../vision/segmenter';

export interface FitEvaluation {
  fitRate: number; // 0..100
  grade: JudgmentGrade;
  totalPlayerPixels: number;
  overlapPixels: number;
  /** 256x144 mask where 1 = colliding pixel to highlight in red */
  collisionMask: Uint8Array;
}

export interface DuoSafeguardStatus {
  warning: string | null;
}

// Offscreen 256x144 canvas reused for zero-allocation wall mask rasterization
const maskCanvas = document.createElement('canvas');
maskCanvas.width = MASK_W;
maskCanvas.height = MASK_H;
const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true })!;

/**
 * Rasterizes the solid wall (1 = solid, 0 = hole) at 256x144.
 */
export function rasterizeWallMask(shapes: readonly HoleShape[], inflatePx = 0): Uint8Array {
  maskCtx.clearRect(0, 0, MASK_W, MASK_H);
  maskCtx.fillStyle = '#ffffff';
  maskCtx.fillRect(0, 0, MASK_W, MASK_H);

  // Cut out holes
  maskCtx.globalCompositeOperation = 'destination-out';
  maskCtx.fillStyle = '#000000';
  drawHoleShapes(maskCtx, shapes, MASK_W, MASK_H, inflatePx);
  maskCtx.globalCompositeOperation = 'source-over';

  const img = maskCtx.getImageData(0, 0, MASK_W, MASK_H).data;
  const solid = new Uint8Array(MASK_W * MASK_H);
  for (let i = 0; i < solid.length; i++) {
    solid[i] = img[i * 4 + 3] > 128 ? 1 : 0;
  }
  return solid;
}

export function gradeFromFitRate(
  fitRate: number,
  thresholdShift = 0,
  leniencyOffset = 0,
  orbShieldBonus = 0,
): JudgmentGrade {
  // Effective shift: higher thresholdShift makes it harder; positive leniencyOffset/orbShieldBonus makes it easier
  const effectiveFit = fitRate + leniencyOffset + orbShieldBonus - thresholdShift;
  if (effectiveFit >= 96) return 'PERFECT';
  if (effectiveFit >= 90) return 'GREAT';
  if (effectiveFit >= 82) return 'GOOD';
  return 'MISS';
}

/**
 * Evaluates Fit Rate = (1 - overlappingWallPixels / totalPlayerPixels) * 100%
 */
export function evaluateWallFit(
  playerMask: Uint8Array,
  wallSolidMask: Uint8Array,
  options: {
    xStart?: number;
    xEnd?: number;
    thresholdShift?: number;
    leniencyOffset?: number;
    orbShieldBonus?: number;
  } = {},
): FitEvaluation {
  const xStart = options.xStart ?? 0;
  const xEnd = options.xEnd ?? MASK_W;
  const collisionMask = new Uint8Array(MASK_W * MASK_H);

  let totalPlayerPixels = 0;
  let overlapPixels = 0;

  for (let y = 0; y < MASK_H; y++) {
    const row = y * MASK_W;
    for (let x = xStart; x < xEnd; x++) {
      const idx = row + x;
      if (playerMask[idx] === 1) {
        totalPlayerPixels++;
        if (wallSolidMask[idx] === 1) {
          overlapPixels++;
          collisionMask[idx] = 1;
        }
      }
    }
  }

  // If player stepped completely out of frame/zone, count as 0%
  const fitRate =
    totalPlayerPixels < 80
      ? 0
      : Math.max(0, Math.min(100, (1 - overlapPixels / totalPlayerPixels) * 100));

  const grade = gradeFromFitRate(
    fitRate,
    options.thresholdShift ?? 0,
    options.leniencyOffset ?? 0,
    options.orbShieldBonus ?? 0,
  );

  return {
    fitRate,
    grade,
    totalPlayerPixels,
    overlapPixels,
    collisionMask,
  };
}

/**
 * Checks Orb hit using 256x144 mask: coverage >= 25% triggers hit.
 */
export function checkOrbHits(
  playerMask: Uint8Array,
  orbs: OrbItem[],
  currentScale: number,
  nowMs: number,
): OrbItem[] {
  const triggered: OrbItem[] = [];
  for (const orb of orbs) {
    if (orb.hit) continue;
    if (currentScale < orb.spawnScale || currentScale > orb.expireScale) continue;

    const cx = orb.nx * MASK_W;
    const cy = orb.ny * MASK_H;
    const r = orb.nr * MASK_H;
    const r2 = r * r;

    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(MASK_W - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(MASK_H - 1, Math.ceil(cy + r));

    let totalInCircle = 0;
    let covered = 0;
    for (let y = y0; y <= y1; y++) {
      const row = y * MASK_W;
      const dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          totalInCircle++;
          if (playerMask[row + x] === 1) {
            covered++;
          }
        }
      }
    }

    if (totalInCircle > 0 && covered / totalInCircle >= 0.25) {
      orb.hit = true;
      orb.hitAtMs = nowMs;
      triggered.push(orb);
    }
  }
  return triggered;
}

/**
 * Duo mode safeguard: warns if players overlap too deeply at the center or step out of frame edges.
 */
export function checkDuoSafeguard(playerMask: Uint8Array): DuoSafeguardStatus {
  let leftPixels = 0;
  let rightPixels = 0;
  let centerSeamPixels = 0;
  let outerEdgePixels = 0;

  for (let y = 0; y < MASK_H; y++) {
    const row = y * MASK_W;
    for (let x = 0; x < MASK_W; x++) {
      if (playerMask[row + x] === 1) {
        if (x < 128) leftPixels++;
        else rightPixels++;

        if (x >= 122 && x <= 134) centerSeamPixels++;
        if (x <= 4 || x >= MASK_W - 5) outerEdgePixels++;
      }
    }
  }

  if (leftPixels < 180 || rightPixels < 180) {
    return { warning: '請兩位玩家分別站入左右兩側引導區！' };
  }
  if (centerSeamPixels > 480) {
    return { warning: '兩人站得太近重疊了，請稍微往左右分開！' };
  }
  if (outerEdgePixels > 360) {
    return { warning: '有玩家太靠近畫面邊緣，請往內側移動一點！' };
  }
  return { warning: null };
}

export interface StartButtonTarget {
  nx: number;
  ny: number;
  nr: number;
  label: string;
}

export interface CalibrationStatus {
  ready: boolean;
  hint: string;
  targets: StartButtonTarget[];
  hits: boolean[];
}

export function getCalibrationTargets(isDuo: boolean): StartButtonTarget[] {
  if (!isDuo) {
    return [
      { nx: 0.31, ny: 0.21, nr: 0.068, label: '左手開始鍵' },
      { nx: 0.69, ny: 0.21, nr: 0.068, label: '右手開始鍵' },
    ];
  }
  return [
    { nx: 0.14, ny: 0.22, nr: 0.058, label: 'P1左' },
    { nx: 0.38, ny: 0.22, nr: 0.058, label: 'P1右' },
    { nx: 0.62, ny: 0.22, nr: 0.058, label: 'P2左' },
    { nx: 0.86, ny: 0.22, nr: 0.058, label: 'P2右' },
  ];
}

function isStartButtonTouched(playerMask: Uint8Array, btn: StartButtonTarget): boolean {
  const cx = btn.nx * MASK_W;
  const cy = btn.ny * MASK_H;
  const r = btn.nr * MASK_H;
  const r2 = r * r;

  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(MASK_W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(MASK_H - 1, Math.ceil(cy + r));

  let total = 0;
  let covered = 0;
  for (let y = y0; y <= y1; y++) {
    const row = y * MASK_W;
    const dy = y - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      if (dx * dx + dy * dy <= r2) {
        total++;
        if (playerMask[row + x] === 1) covered++;
      }
    }
  }
  return total > 0 && covered / total >= 0.18;
}

/**
 * Helper to strictly verify one player's full body (head, torso, both feet)
 * is completely inside the horizontal range [xMin, xMax] with top/bottom/side clearance.
 */
function checkPlayerInBox(
  playerMask: Uint8Array,
  xMin: number,
  xMax: number,
): { ok: boolean; hint: string } {
  const width = xMax - xMin;
  const cx = xMin + width * 0.5;

  let bodyPx = 0;
  let headPx = 0; // y: 0.10 .. 0.32
  let torsoPx = 0; // y: 0.32 .. 0.64
  let legsPx = 0; // y: 0.64 .. 0.90
  let leftFootPx = 0;
  let rightFootPx = 0;

  let topClipPx = 0; // y < 0.06
  let bottomClipPx = 0; // y > 0.94
  let leftClipPx = 0; // x < xMin + 4
  let rightClipPx = 0; // x > xMax - 4

  for (let y = 0; y < MASK_H; y++) {
    const row = y * MASK_W;
    for (let x = xMin; x <= xMax; x++) {
      if (playerMask[row + x] !== 1) continue;
      bodyPx++;

      if (y < MASK_H * 0.06) topClipPx++;
      if (y > MASK_H * 0.94) bottomClipPx++;
      if (x < xMin + 4) leftClipPx++;
      if (x > xMax - 4) rightClipPx++;

      if (y >= MASK_H * 0.10 && y < MASK_H * 0.32) headPx++;
      else if (y >= MASK_H * 0.32 && y < MASK_H * 0.64) torsoPx++;
      else if (y >= MASK_H * 0.64 && y <= MASK_H * 0.91) {
        legsPx++;
        if (x < cx) leftFootPx++;
        else rightFootPx++;
      }
    }
  }

  if (bodyPx < 350) {
    return { ok: false, hint: '尚未偵測到完整身影，請站入框線內' };
  }
  if (topClipPx > 35 || bottomClipPx > 65) {
    return { ok: false, hint: '頭或腳貼到畫面邊緣了，請往後退讓全身完整入鏡' };
  }
  if (leftClipPx > 45 || rightClipPx > 45) {
    return { ok: false, hint: '身體超出框線左右邊緣，請往框線中央移動' };
  }
  if (headPx < 45 || torsoPx < 150 || legsPx < 90 || leftFootPx < 25 || rightFootPx < 25) {
    return { ok: false, hint: '請退後站好，確保頭、軀幹與雙腳都明確在框內' };
  }

  return { ok: true, hint: '全身已入鏡！請雙手同時觸碰高處開始鍵' };
}

/**
 * Calibration check: requires full body in frame AND both hands touching the high START buttons for 2s.
 */
export function checkCalibrationReady(playerMask: Uint8Array, isDuo: boolean): CalibrationStatus {
  const targets = getCalibrationTargets(isDuo);
  const hits = targets.map((t) => isStartButtonTouched(playerMask, t));
  const allTouched = hits.every(Boolean);

  if (!isDuo) {
    const res = checkPlayerInBox(playerMask, 48, 208);
    if (!res.ok) {
      return { ready: false, hint: res.hint, targets, hits };
    }
    if (!allTouched) {
      return {
        ready: false,
        hint: '全身已入鏡！請雙手舉高同時觸碰上方兩個「開始鍵」2 秒',
        targets,
        hits,
      };
    }
    return {
      ready: true,
      hint: '雙手觸碰開始鍵中！保持 2 秒即將開始...',
      targets,
      hits,
    };
  }

  // Duo: check center seam (x in 120..136) is clear
  let seamPx = 0;
  for (let y = 0; y < MASK_H; y++) {
    const row = y * MASK_W;
    for (let x = 120; x <= 136; x++) {
      if (playerMask[row + x] === 1) seamPx++;
    }
  }
  if (seamPx > 120) {
    return {
      ready: false,
      hint: '雙人請分別站往左右兩側框內，勿重疊中央線',
      targets,
      hits,
    };
  }

  const p1 = checkPlayerInBox(playerMask, 12, 118);
  const p2 = checkPlayerInBox(playerMask, 138, 244);

  if (!p1.ok && !p2.ok) {
    return {
      ready: false,
      hint: 'P1 與 P2 請退後站入左右框內（需完整看到頭與雙腳）',
      targets,
      hits,
    };
  }
  if (!p1.ok) {
    return { ready: false, hint: `P1（左側）：${p1.hint}`, targets, hits };
  }
  if (!p2.ok) {
    return { ready: false, hint: `P2（右側）：${p2.hint}`, targets, hits };
  }
  if (!allTouched) {
    return {
      ready: false,
      hint: '雙人全身已就位！請兩人同時舉起雙手觸碰上方 4 個「開始鍵」2 秒',
      targets,
      hits,
    };
  }
  return {
    ready: true,
    hint: '4 個開始鍵全數觸碰中！保持 2 秒即將開始...',
    targets,
    hits,
  };
}
