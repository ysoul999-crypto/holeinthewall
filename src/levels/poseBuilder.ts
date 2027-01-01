import { HoleShape, PoseDef, CoopPoseDef, StageQuestion } from './types';

export interface HumanoidSpec {
  /** Center X of pelvis/torso [0..1] */
  cx?: number;
  /** Hip center Y [0..1] */
  hipY?: number;
  /** Scale multiplier (1.0 = standard standing height) */
  scale?: number;
  /** Torso lean angle in degrees (-45..45, positive leans right) */
  leanDeg?: number;
  /** Head offset [dx, dy] */
  headOffset?: [number, number];
  /** Head radius */
  headR?: number;
  /** Torso width/height */
  torsoW?: number;
  torsoH?: number;
  /** Left arm: [elbowDx, elbowDy, handDx, handDy] relative to left shoulder */
  leftArm?: [number, number, number, number];
  /** Right arm: [elbowDx, elbowDy, handDx, handDy] relative to right shoulder */
  rightArm?: [number, number, number, number];
  /** Left leg: [kneeDx, kneeDy, footDx, footDy] relative to left hip */
  leftLeg?: [number, number, number, number];
  /** Right leg: [kneeDx, kneeDy, footDx, footDy] relative to right hip */
  rightLeg?: [number, number, number, number];
  /** Limb thickness */
  armR?: number;
  legR?: number;
  /** Extra shapes (e.g. flared skirt, cape, wide rock cutout) */
  extras?: HoleShape[];
}

/**
 * Builds an expressive humanoid silhouette from joint offsets.
 * Aspect ratio is 16:9, so x-offsets are scaled by 9/16 where needed to feel natural.
 */
export function buildHumanoid(spec: HumanoidSpec): HoleShape[] {
  const cx = spec.cx ?? 0.5;
  const hipY = spec.hipY ?? 0.58;
  const s = (spec.scale ?? 1.0) * 1.08;
  const leanRad = ((spec.leanDeg ?? 0) * Math.PI) / 180;

  const torsoH = (spec.torsoH ?? 0.22) * s;
  const torsoW = (spec.torsoW ?? 0.126) * s;
  const armR = (spec.armR ?? 0.068) * s;
  const legR = (spec.legR ?? 0.078) * s;
  const headR = (spec.headR ?? 0.094) * s;

  // Shoulder center rotated around hip
  const shX = cx + Math.sin(leanRad) * torsoH * 0.5625;
  const shY = hipY - Math.cos(leanRad) * torsoH;

  // Head
  const [hdx, hdy] = spec.headOffset ?? [0, 0];
  const headX = shX + Math.sin(leanRad) * (headR * 1.15) * 0.5625 + hdx * s;
  const headY = shY - Math.cos(leanRad) * (headR * 1.35) + hdy * s;

  const shapes: HoleShape[] = [
    // Head
    { type: 'circle', cx: headX, cy: headY, r: headR },
    // Torso capsule
    { type: 'capsule', x1: cx, y1: hipY, x2: shX, y2: shY, r: torsoW * 0.85 },
  ];

  // Shoulders
  const shoulderHalfW = torsoW * 0.72;
  const lShX = shX - shoulderHalfW;
  const rShX = shX + shoulderHalfW;
  const lShY = shY + 0.015 * s;
  const rShY = shY + 0.015 * s;

  const [laEx, laEy, laHx, laHy] = spec.leftArm ?? [-0.055, 0.08, -0.075, 0.17];
  shapes.push(
    {
      type: 'capsule',
      x1: lShX,
      y1: lShY,
      x2: lShX + laEx * s,
      y2: lShY + laEy * s,
      r: armR,
    },
    {
      type: 'capsule',
      x1: lShX + laEx * s,
      y1: lShY + laEy * s,
      x2: lShX + laHx * s,
      y2: lShY + laHy * s,
      r: armR * 0.92,
    },
  );

  const [raEx, raEy, raHx, raHy] = spec.rightArm ?? [0.055, 0.08, 0.075, 0.17];
  shapes.push(
    {
      type: 'capsule',
      x1: rShX,
      y1: rShY,
      x2: rShX + raEx * s,
      y2: rShY + raEy * s,
      r: armR,
    },
    {
      type: 'capsule',
      x1: rShX + raEx * s,
      y1: rShY + raEy * s,
      x2: rShX + raHx * s,
      y2: rShY + raHy * s,
      r: armR * 0.92,
    },
  );

  // Hips
  const hipHalfW = torsoW * 0.48;
  const lHipX = cx - hipHalfW;
  const rHipX = cx + hipHalfW;

  const [llKx, llKy, llFx, llFy] = spec.leftLeg ?? [-0.015, 0.16, -0.02, 0.34];
  shapes.push(
    {
      type: 'capsule',
      x1: lHipX,
      y1: hipY,
      x2: lHipX + llKx * s,
      y2: hipY + llKy * s,
      r: legR,
    },
    {
      type: 'capsule',
      x1: lHipX + llKx * s,
      y1: hipY + llKy * s,
      x2: lHipX + llFx * s,
      y2: hipY + llFy * s,
      r: legR * 0.9,
    },
  );

  const [rlKx, rlKy, rlFx, rlFy] = spec.rightLeg ?? [0.015, 0.16, 0.02, 0.34];
  shapes.push(
    {
      type: 'capsule',
      x1: rHipX,
      y1: hipY,
      x2: rHipX + rlKx * s,
      y2: hipY + rlKy * s,
      r: legR,
    },
    {
      type: 'capsule',
      x1: rHipX + rlKx * s,
      y1: hipY + rlKy * s,
      x2: rHipX + rlFx * s,
      y2: hipY + rlFy * s,
      r: legR * 0.9,
    },
  );

  // Smoothly lower crotch apex by bridging between left & right upper thighs (no center "third leg"!)
  if (llFy > 0.10 && rlFy > 0.10 && llKy > 0.05 && rlKy > 0.05) {
    const tBridge = 0.44;
    const bridgeY = hipY + Math.min(llKy, rlKy) * s * tBridge;
    const lBridgeX = lHipX + llKx * s * tBridge;
    const rBridgeX = rHipX + rlKx * s * tBridge;
    shapes.push({
      type: 'polygon',
      points: [
        [lHipX, hipY],
        [rHipX, hipY],
        [rBridgeX, bridgeY],
        [lBridgeX, bridgeY],
      ],
    });
  }

  if (spec.extras) {
    shapes.push(...spec.extras);
  }

  return shapes;
}

/**
 * Generates an irregular rock-chiseled polygon around a center (for Stage 1 rough rock holes).
 */
export function buildRoughRockHole(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: number,
  pointsCount = 16,
): HoleShape {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < pointsCount; i++) {
    const angle = (i / pointsCount) * Math.PI * 2;
    const jitter = 0.78 + 0.42 * Math.abs(Math.sin(seed * 13.37 + i * 2.71));
    pts.push([
      cx + Math.cos(angle) * rx * jitter,
      cy + Math.sin(angle) * ry * jitter,
    ]);
  }
  return { type: 'polygon', points: pts };
}

/** Horizontally mirrors a list of HoleShapes around x = 0.5 */
export function mirrorShapes(shapes: HoleShape[], axisX = 0.5): HoleShape[] {
  const mx = (x: number) => axisX * 2 - x;
  return shapes.map((sh) => {
    switch (sh.type) {
      case 'circle':
        return { ...sh, cx: mx(sh.cx) };
      case 'ellipse':
        return { ...sh, cx: mx(sh.cx), rot: sh.rot ? -sh.rot : 0 };
      case 'capsule':
        return { ...sh, x1: mx(sh.x1), x2: mx(sh.x2) };
      case 'rect':
        return { ...sh, x: mx(sh.x + sh.w), rot: sh.rot ? -sh.rot : 0 };
      case 'polygon':
        return {
          ...sh,
          points: sh.points.map(([px, py]) => [mx(px), py] as [number, number]),
        };
      case 'svgPath':
        return sh;
    }
  });
}

/**
 * Scales and translates shapes into a left (0..0.5) or right (0.5..1.0) zone for Duo Versus.
 */
export function placeShapesInZone(
  shapes: HoleShape[],
  zone: 'p1' | 'p2',
  scaleFactor = 0.56,
): HoleShape[] {
  const targetCenterX = zone === 'p1' ? 0.26 : 0.74;
  const tx = (x: number) => targetCenterX + (x - 0.5) * scaleFactor;
  const ty = (y: number) => 0.52 + (y - 0.52) * Math.min(0.95, scaleFactor * 1.45);
  const tr = (r: number) => r * Math.min(0.95, scaleFactor * 1.38);

  return shapes.map((sh) => {
    switch (sh.type) {
      case 'circle':
        return { ...sh, cx: tx(sh.cx), cy: ty(sh.cy), r: tr(sh.r) };
      case 'ellipse':
        return {
          ...sh,
          cx: tx(sh.cx),
          cy: ty(sh.cy),
          rx: sh.rx * scaleFactor,
          ry: tr(sh.ry),
        };
      case 'capsule':
        return {
          ...sh,
          x1: tx(sh.x1),
          y1: ty(sh.y1),
          x2: tx(sh.x2),
          y2: ty(sh.y2),
          r: tr(sh.r),
        };
      case 'rect':
        return {
          ...sh,
          x: tx(sh.x),
          y: ty(sh.y),
          w: sh.w * scaleFactor,
          h: tr(sh.h),
        };
      case 'polygon':
        return {
          ...sh,
          points: sh.points.map(([px, py]) => [tx(px), ty(py)] as [number, number]),
        };
      case 'svgPath':
        return sh;
    }
  });
}

/**
 * Scales a pose's HoleShapes to match the player's calibrated body height & floor anchor
 * so the wall hole fits the player's actual size instead of overscaling at impact.
 */
export function fitShapesToPlayerBody(
  shapes: HoleShape[],
  bodyScale: number,
  anchorBottomY: number,
  keepGrounded: boolean,
): HoleShape[] {
  if (Math.abs(bodyScale - 1.0) < 0.03 && Math.abs(anchorBottomY - 0.88) < 0.03) {
    return shapes;
  }

  let minX = 1;
  let maxX = 0;
  for (const sh of shapes) {
    if (sh.type === 'circle') {
      minX = Math.min(minX, sh.cx - sh.r * 0.5625);
      maxX = Math.max(maxX, sh.cx + sh.r * 0.5625);
    } else if (sh.type === 'ellipse') {
      minX = Math.min(minX, sh.cx - sh.rx);
      maxX = Math.max(maxX, sh.cx + sh.rx);
    } else if (sh.type === 'capsule') {
      minX = Math.min(minX, sh.x1 - sh.r * 0.5625, sh.x2 - sh.r * 0.5625);
      maxX = Math.max(maxX, sh.x1 + sh.r * 0.5625, sh.x2 + sh.r * 0.5625);
    } else if (sh.type === 'rect') {
      minX = Math.min(minX, sh.x);
      maxX = Math.max(maxX, sh.x + sh.w);
    } else if (sh.type === 'polygon') {
      for (const [px] of sh.points) {
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
      }
    }
  }
  const cx = minX <= maxX ? (minX + maxX) * 0.5 : 0.5;
  const refBottomY = 0.88;
  const sx = (x: number) => cx + (x - cx) * bodyScale;
  const sy = (y: number) => anchorBottomY + (y - refBottomY) * bodyScale;
  const sr = (r: number) => r * bodyScale;

  const scaled = shapes.map((sh): HoleShape => {
    switch (sh.type) {
      case 'circle':
        return { ...sh, cx: sx(sh.cx), cy: sy(sh.cy), r: sr(sh.r) };
      case 'ellipse':
        return { ...sh, cx: sx(sh.cx), cy: sy(sh.cy), rx: sr(sh.rx), ry: sr(sh.ry) };
      case 'capsule':
        return {
          ...sh,
          x1: sx(sh.x1),
          y1: sy(sh.y1),
          x2: sx(sh.x2),
          y2: sy(sh.y2),
          r: sr(sh.r),
        };
      case 'rect':
        return {
          ...sh,
          x: sx(sh.x),
          y: sy(sh.y),
          w: sr(sh.w),
          h: sr(sh.h),
        };
      case 'polygon':
        return {
          ...sh,
          points: sh.points.map(([px, py]) => [sx(px), sy(py)] as [number, number]),
        };
      case 'svgPath':
        return sh;
    }
  });

  return keepGrounded ? groundShapesToFloor(scaled) : scaled;
}

/**
 * Fisher-Yates shuffle + ID deduplication, strictly returning `count` unique items.
 */
export function buildShuffledDeck<T extends { id: string }>(
  items: readonly T[],
  count = 20,
): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const item of items) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      unique.push(item);
    }
  }
  const arr = [...unique];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, Math.min(count, arr.length));
}

/**
 * Grounds holes to the floor (y = 1.02) for Stages 1-5 so players don't trip on a bottom wall lip.
 */
export function groundShapesToFloor(shapes: HoleShape[]): HoleShape[] {
  const grounded: HoleShape[] = shapes.map((sh) => {
    if (sh.type === 'capsule') {
      // Extend any lower-leg capsule that reaches y >= 0.70 all the way to the floor
      if (sh.y2 >= 0.70 && sh.y2 >= sh.y1) {
        return { ...sh, y2: 1.02 };
      }
      if (sh.y1 >= 0.70 && sh.y1 > sh.y2) {
        return { ...sh, y1: 1.02 };
      }
    } else if (sh.type === 'rect' && sh.y + sh.h >= 0.72) {
      return { ...sh, h: Math.max(sh.h, 1.04 - sh.y) };
    }
    return sh;
  });

  // For polygon rock holes (Stage 1), also add a wide floor doorway connecting the bottom to y=1.02
  for (const sh of shapes) {
    if (sh.type === 'polygon' && sh.points.length >= 3) {
      let minX = 1;
      let maxX = 0;
      let maxY = 0;
      for (const [px, py] of sh.points) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
      if (maxY >= 0.72) {
        const padW = (maxX - minX) * 0.62;
        const cx = (minX + maxX) * 0.5;
        grounded.push({
          type: 'rect',
          x: cx - padW * 0.5,
          y: maxY - 0.08,
          w: padW,
          h: 1.04 - (maxY - 0.08),
          rx: 0.02,
        });
      }
    }
  }
  return grounded;
}

/**
 * Computes horizontal bounds [minX, maxX] of shapes and shifts them randomly
 * to Left, Center, or Right while keeping the entire hole safely within [margin, 1 - margin].
 */
export function randomizeHorizontalSlot(
  shapes: HoleShape[],
  maxShift = 0.19,
  margin = 0.05,
): HoleShape[] {
  let minX = 1;
  let maxX = 0;
  for (const sh of shapes) {
    switch (sh.type) {
      case 'circle':
        minX = Math.min(minX, sh.cx - sh.r * 0.5625);
        maxX = Math.max(maxX, sh.cx + sh.r * 0.5625);
        break;
      case 'ellipse':
        minX = Math.min(minX, sh.cx - sh.rx);
        maxX = Math.max(maxX, sh.cx + sh.rx);
        break;
      case 'capsule':
        minX = Math.min(minX, sh.x1 - sh.r * 0.5625, sh.x2 - sh.r * 0.5625);
        maxX = Math.max(maxX, sh.x1 + sh.r * 0.5625, sh.x2 + sh.r * 0.5625);
        break;
      case 'rect':
        minX = Math.min(minX, sh.x);
        maxX = Math.max(maxX, sh.x + sh.w);
        break;
      case 'polygon':
        for (const [px] of sh.points) {
          minX = Math.min(minX, px);
          maxX = Math.max(maxX, px);
        }
        break;
    }
  }

  const slots = [-1, 0, 1];
  const slot = slots[Math.floor(Math.random() * slots.length)];
  if (slot === 0) return shapes;

  let dx = slot * maxShift;
  if (minX + dx < margin) dx = margin - minX;
  if (maxX + dx > 1 - margin) dx = 1 - margin - maxX;

  return shapes.map((sh) => {
    switch (sh.type) {
      case 'circle':
        return { ...sh, cx: sh.cx + dx };
      case 'ellipse':
        return { ...sh, cx: sh.cx + dx };
      case 'capsule':
        return { ...sh, x1: sh.x1 + dx, x2: sh.x2 + dx };
      case 'rect':
        return { ...sh, x: sh.x + dx };
      case 'polygon':
        return {
          ...sh,
          points: sh.points.map(([px, py]) => [px + dx, py] as [number, number]),
        };
      case 'svgPath':
        return sh;
    }
  });
}

export function poseToQuestion(
  pose: PoseDef,
  forceMirror = false,
  versusMode = false,
): StageQuestion {
  const shouldMirror =
    forceMirror || (pose.allowMirror === true && pose.stage >= 6 && Math.random() < 0.5);
  let baseShapes = shouldMirror ? mirrorShapes(pose.shapes) : pose.shapes;
  if (pose.stage <= 6) {
    baseShapes = groundShapesToFloor(baseShapes);
  }
  if (versusMode) {
    let p1Shapes = placeShapesInZone(baseShapes, 'p1', 0.54);
    let p2Shapes = placeShapesInZone(baseShapes, 'p2', 0.54);
    if (pose.stage <= 6) {
      p1Shapes = groundShapesToFloor(p1Shapes);
      p2Shapes = groundShapesToFloor(p2Shapes);
    }
    return {
      id: pose.id,
      name: pose.name,
      funnyTag: pose.funnyTag,
      chiselSeed: pose.chiselSeed,
      roughness: pose.roughness ?? 1.0,
      mirrored: shouldMirror,
      shapes: [...p1Shapes, ...p2Shapes],
      p1Shapes,
      p2Shapes,
    };
  }
  // Randomize Left / Center / Right placement for every question!
  baseShapes = randomizeHorizontalSlot(baseShapes, 0.19, 0.05);
  return {
    id: pose.id,
    name: pose.name,
    funnyTag: pose.funnyTag,
    chiselSeed: pose.chiselSeed,
    roughness: pose.roughness ?? 1.0,
    mirrored: shouldMirror,
    shapes: baseShapes,
  };
}

export function coopPoseToQuestion(pose: CoopPoseDef): StageQuestion {
  const base = pose.minStage <= 5 ? groundShapesToFloor(pose.shapes) : pose.shapes;
  return {
    id: pose.id,
    name: pose.name,
    funnyTag: pose.funnyTag,
    chiselSeed: pose.chiselSeed,
    roughness: pose.roughness ?? 1.0,
    mirrored: false,
    shapes: randomizeHorizontalSlot(base, 0.08, 0.04),
  };
}

/**
 * Draws a list of HoleShapes onto a 2D canvas context.
 * Assumes current transform maps [0..width] x [0..height].
 */
export function drawHoleShapes(
  ctx: CanvasRenderingContext2D,
  shapes: readonly HoleShape[],
  width: number,
  height: number,
  inflatePx = 0,
): void {
  for (const sh of shapes) {
    switch (sh.type) {
      case 'circle': {
        ctx.beginPath();
        ctx.arc(sh.cx * width, sh.cy * height, Math.max(1, sh.r * height + inflatePx), 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'ellipse': {
        ctx.beginPath();
        ctx.ellipse(
          sh.cx * width,
          sh.cy * height,
          Math.max(1, sh.rx * width + inflatePx),
          Math.max(1, sh.ry * height + inflatePx),
          sh.rot ?? 0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        break;
      }
      case 'capsule': {
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(2, sh.r * 2 * height + inflatePx * 2);
        ctx.strokeStyle = ctx.fillStyle;
        ctx.beginPath();
        ctx.moveTo(sh.x1 * width, sh.y1 * height);
        ctx.lineTo(sh.x2 * width, sh.y2 * height);
        ctx.stroke();
        ctx.restore();
        break;
      }
      case 'rect': {
        ctx.save();
        const rx = sh.x * width;
        const ry = sh.y * height;
        const rw = sh.w * width;
        const rh = sh.h * height;
        if (sh.rot) {
          ctx.translate(rx + rw / 2, ry + rh / 2);
          ctx.rotate(sh.rot);
          ctx.beginPath();
          ctx.roundRect(-rw / 2 - inflatePx, -rh / 2 - inflatePx, rw + inflatePx * 2, rh + inflatePx * 2, (sh.rx ?? 0.01) * height);
        } else {
          ctx.beginPath();
          ctx.roundRect(rx - inflatePx, ry - inflatePx, rw + inflatePx * 2, rh + inflatePx * 2, (sh.rx ?? 0.01) * height);
        }
        ctx.fill();
        ctx.restore();
        break;
      }
      case 'polygon': {
        if (sh.points.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(sh.points[0][0] * width, sh.points[0][1] * height);
        for (let i = 1; i < sh.points.length; i++) {
          ctx.lineTo(sh.points[i][0] * width, sh.points[i][1] * height);
        }
        ctx.closePath();
        ctx.fill();
        if (inflatePx > 0) {
          ctx.save();
          ctx.lineJoin = 'round';
          ctx.lineWidth = inflatePx * 2;
          ctx.strokeStyle = ctx.fillStyle;
          ctx.stroke();
          ctx.restore();
        }
        break;
      }
      case 'svgPath': {
        ctx.save();
        ctx.scale(width / 1000, height / 562.5);
        const path = new Path2D(sh.d);
        ctx.fill(path);
        ctx.restore();
        break;
      }
    }
  }
}
