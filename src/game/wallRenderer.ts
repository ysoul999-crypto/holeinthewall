import { OrbItem, StageConfig } from '../types/game';
import { HoleShape, StageQuestion } from '../levels/types';
import { drawHoleShapes } from '../levels/poseBuilder';
import { MASK_W, MASK_H } from '../vision/segmenter';
import type { StartButtonTarget } from './collision';

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  rot: number;
  vrot: number;
  kind?: 'debris' | 'splash' | 'star';
}

export interface KiBeamAttack {
  fromSide: 'p1' | 'p2';
  toSide: 'p1' | 'p2';
  startMs: number;
  durationMs: number;
  impactSpawned: boolean;
}
export interface ShockwaveRing {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  maxLife: number;
}

export class WallRenderer {
  private wallCanvas: HTMLCanvasElement;
  private wallCtx: CanvasRenderingContext2D;
  private wallDepthCanvas: HTMLCanvasElement;
  private wallDepthCtx: CanvasRenderingContext2D;
  private collisionCanvas: HTMLCanvasElement;
  private collisionCtx: CanvasRenderingContext2D;
  private collisionImageData: ImageData;
  private outlineCanvas: HTMLCanvasElement;
  private outlineCtx: CanvasRenderingContext2D;
  private outlineImageData: ImageData;
  private studioCacheCanvas: HTMLCanvasElement;
  private studioCacheCtx: CanvasRenderingContext2D;
  private studioCacheKey = '';
  private vignetteCacheCanvas: HTMLCanvasElement;
  private vignetteCacheCtx: CanvasRenderingContext2D;
  private vignetteCacheKey = '';
  private smokePuffCanvas: HTMLCanvasElement;
  private readonly isMobile =
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
    Math.min(window.screen.width, window.screen.height) <= 900;
  private cachedWallKey = '';

  public particles: Particle[] = [];
  public shockwaves: ShockwaveRing[] = [];
  public kiBeams: KiBeamAttack[] = [];

  constructor() {
    this.wallCanvas = document.createElement('canvas');
    this.wallCanvas.width = 960;
    this.wallCanvas.height = 540;
    this.wallCtx = this.wallCanvas.getContext('2d')!;

    this.wallDepthCanvas = document.createElement('canvas');
    this.wallDepthCanvas.width = 960;
    this.wallDepthCanvas.height = 540;
    this.wallDepthCtx = this.wallDepthCanvas.getContext('2d')!;

    this.collisionCanvas = document.createElement('canvas');
    this.collisionCanvas.width = MASK_W;
    this.collisionCanvas.height = MASK_H;
    this.collisionCtx = this.collisionCanvas.getContext('2d')!;
    this.collisionImageData = this.collisionCtx.createImageData(MASK_W, MASK_H);

    this.outlineCanvas = document.createElement('canvas');
    this.outlineCanvas.width = MASK_W;
    this.outlineCanvas.height = MASK_H;
    this.outlineCtx = this.outlineCanvas.getContext('2d')!;
    this.outlineImageData = this.outlineCtx.createImageData(MASK_W, MASK_H);

    this.studioCacheCanvas = document.createElement('canvas');
    this.studioCacheCtx = this.studioCacheCanvas.getContext('2d')!;

    this.vignetteCacheCanvas = document.createElement('canvas');
    this.vignetteCacheCtx = this.vignetteCacheCanvas.getContext('2d')!;

    // Pre-render a single soft smoke puff sprite to avoid 14 createRadialGradient calls/frame
    this.smokePuffCanvas = document.createElement('canvas');
    this.smokePuffCanvas.width = 128;
    this.smokePuffCanvas.height = 128;
    const pctx = this.smokePuffCanvas.getContext('2d')!;
    const pg = pctx.createRadialGradient(64, 64, 6, 64, 64, 64);
    pg.addColorStop(0, 'rgba(203, 213, 225, 0.78)');
    pg.addColorStop(0.55, 'rgba(148, 163, 184, 0.52)');
    pg.addColorStop(1, 'rgba(71, 85, 105, 0)');
    pctx.fillStyle = pg;
    pctx.fillRect(0, 0, 128, 128);
  }

  /**
   * Renders a real-time glowing contour around the player's MediaPipe segmentation mask.
   * Color shifts from Neon Cyan (safe) -> Amber (warning) -> Bright Red (danger/hit).
   */
  public renderPlayerOutline(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    playerMask: Uint8Array,
    dangerState: 'safe' | 'warn' | 'danger',
  ): void {
    const imgData = this.outlineImageData;
    const data = imgData.data;
    data.fill(0);

    let r = 34;
    let g = 211;
    let b = 238; // Cyan #22d3ee
    if (dangerState === 'warn') {
      r = 245;
      g = 158;
      b = 11; // Amber #f59e0b
    } else if (dangerState === 'danger') {
      r = 239;
      g = 68;
      b = 68; // Red #ef4444
    }

    for (let y = 1; y < MASK_H - 1; y++) {
      const row = y * MASK_W;
      for (let x = 1; x < MASK_W - 1; x++) {
        const idx = row + x;
        if (playerMask[idx] !== 1) continue;
        // Edge pixel if any 4-neighbor is background
        if (
          playerMask[idx - 1] === 0 ||
          playerMask[idx + 1] === 0 ||
          playerMask[idx - MASK_W] === 0 ||
          playerMask[idx + MASK_W] === 0
        ) {
          const p = idx * 4;
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
          data[p + 3] = 235;
        }
      }
    }

    this.outlineCtx.putImageData(imgData, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.shadowColor = `rgb(${r}, ${g}, ${b})`;
    ctx.shadowBlur = 12;
    ctx.drawImage(this.outlineCanvas, 0, 0, canvasW, canvasH);
    ctx.restore();
  }

  public spawnKiBeam(fromSide: 'p1' | 'p2', toSide: 'p1' | 'p2', nowMs: number): void {
    this.kiBeams.push({
      fromSide,
      toSide,
      startMs: nowMs,
      durationMs: 1150,
      impactSpawned: false,
    });
  }

  /**
   * Renders a dramatic Dragon Ball Kamehameha-style energy beam shooting from attacker to target.
   */
  public updateAndDrawKiBeams(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    nowMs: number,
  ): void {
    for (let i = this.kiBeams.length - 1; i >= 0; i--) {
      const b = this.kiBeams[i];
      const elapsed = nowMs - b.startMs;
      if (elapsed >= b.durationMs) {
        this.kiBeams.splice(i, 1);
        continue;
      }
      const p = elapsed / b.durationMs; // 0..1
      const startX = canvasW * (b.fromSide === 'p1' ? 0.18 : 0.82);
      const endX = canvasW * (b.toSide === 'p1' ? 0.22 : 0.78);
      const y = canvasH * 0.44;

      // Beam extends fast (0..0.32), holds & blasts (0.32..0.75), fades out (0.75..1.0)
      const reach = Math.min(1, p / 0.30);
      const curEndX = startX + (endX - startX) * reach;
      const alpha = p > 0.75 ? Math.max(0, (1 - p) / 0.25) : 1;
      const beamThick = p < 0.3 ? 18 + reach * 34 : 52 + Math.sin(nowMs * 0.08) * 10;

      const outerColor = b.fromSide === 'p1' ? '#22d3ee' : '#f472b6';
      const midColor = '#fde047';

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha;

      // 1. Origin charging sphere
      const orbR = 32 + Math.sin(nowMs * 0.06) * 6;
      const orbGrad = ctx.createRadialGradient(startX, y, 4, startX, y, orbR * 1.8);
      orbGrad.addColorStop(0, '#ffffff');
      orbGrad.addColorStop(0.4, midColor);
      orbGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(startX, y, orbR * 1.8, 0, Math.PI * 2);
      ctx.fill();

      // 2. Outer energy beam
      ctx.lineCap = 'round';
      ctx.shadowColor = outerColor;
      ctx.shadowBlur = 32;
      ctx.strokeStyle = outerColor;
      ctx.lineWidth = beamThick * 1.5;
      ctx.beginPath();
      ctx.moveTo(startX, y);
      ctx.lineTo(curEndX, y);
      ctx.stroke();

      // 3. Golden mid beam
      ctx.shadowColor = midColor;
      ctx.shadowBlur = 18;
      ctx.strokeStyle = midColor;
      ctx.lineWidth = beamThick * 0.9;
      ctx.beginPath();
      ctx.moveTo(startX, y);
      ctx.lineTo(curEndX, y);
      ctx.stroke();

      // 4. White-hot core beam
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = beamThick * 0.42;
      ctx.beginPath();
      ctx.moveTo(startX, y);
      ctx.lineTo(curEndX, y);
      ctx.stroke();

      // 5. Impact explosion when beam hits target!
      if (reach >= 1) {
        if (!b.impactSpawned) {
          b.impactSpawned = true;
          this.spawnShockwave(endX, y, canvasW * 0.42, outerColor);
          this.spawnShockwave(endX, y, canvasW * 0.28, '#fde047');
          this.spawnParticles(endX, y, 36, ['#ffffff', '#fde047', outerColor, '#ec4899'], 11, 'star');
        }
        const blastR = 54 + Math.sin(nowMs * 0.09) * 14;
        const blastGrad = ctx.createRadialGradient(endX, y, 6, endX, y, blastR * 2.1);
        blastGrad.addColorStop(0, '#ffffff');
        blastGrad.addColorStop(0.35, midColor);
        blastGrad.addColorStop(0.7, outerColor);
        blastGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = blastGrad;
        ctx.beginPath();
        ctx.arc(endX, y, blastR * 2.1, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  /**
   * Subtle studio radial vignette to focus attention on the center runway and player.
   */
  public renderStageVignette(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    tension = 0,
    nowMs = 0,
  ): void {
    const clampedTension = Math.max(0, Math.min(1, tension));
    if (clampedTension <= 0.05) {
      const vKey = `${canvasW}x${canvasH}`;
      if (vKey !== this.vignetteCacheKey) {
        this.vignetteCacheKey = vKey;
        this.vignetteCacheCanvas.width = canvasW;
        this.vignetteCacheCanvas.height = canvasH;
        const vctx = this.vignetteCacheCtx;
        const cx = canvasW * 0.5;
        const cy = canvasH * 0.5;
        const grad = vctx.createRadialGradient(cx, cy, canvasW * 0.30, cx, cy, canvasW * 0.72);
        grad.addColorStop(0, 'rgba(9, 14, 26, 0)');
        grad.addColorStop(1, 'rgba(9, 14, 26, 0.52)');
        vctx.fillStyle = grad;
        vctx.fillRect(0, 0, canvasW, canvasH);
      }
      ctx.drawImage(this.vignetteCacheCanvas, 0, 0);
      return;
    }

    const cx = canvasW * 0.5;
    const cy = canvasH * 0.5;
    const pulse = 0.8 + 0.2 * Math.sin(nowMs * 0.022);
    const innerRadius = canvasW * (0.30 - clampedTension * 0.09);
    const outerAlpha = 0.52 + clampedTension * 0.28 * pulse;
    const grad = ctx.createRadialGradient(
      cx,
      cy,
      innerRadius,
      cx,
      cy,
      canvasW * 0.72,
    );
    grad.addColorStop(0, 'rgba(9, 14, 26, 0)');
    grad.addColorStop(0.72, `rgba(127, 29, 29, ${(0.24 * clampedTension * pulse).toFixed(3)})`);
    grad.addColorStop(1, `rgba(9, 14, 26, ${outerAlpha.toFixed(3)})`);
    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.restore();
  }

  private getRunwayGeometry(
    canvasW: number,
    canvasH: number,
    isDuo: boolean,
    canvasEl?: HTMLCanvasElement,
  ) {
    const cx = canvasW * 0.5;
    // Account for CSS `object-fit: cover` vertical cropping on wide mobile screens (e.g. iPhone 11 19.5:9)
    let visibleTopY = 0;
    let visibleBottomY = canvasH;
    if (canvasEl && canvasEl.clientWidth > 0 && canvasEl.clientHeight > 0) {
      const displayAspect = canvasEl.clientWidth / canvasEl.clientHeight;
      const canvasAspect = canvasW / canvasH;
      if (displayAspect > canvasAspect + 0.02) {
        const visibleHFrac = canvasAspect / displayAspect;
        visibleTopY = canvasH * (1 - visibleHFrac) * 0.5;
        visibleBottomY = canvasH * (1 + visibleHFrac) * 0.5;
      }
    }
    const visibleH = visibleBottomY - visibleTopY;

    const halfTopRatio = isDuo ? 0.17 : 0.14;
    const railLeftTopX = cx - canvasW * halfTopRatio;
    const railRightTopX = cx + canvasW * halfTopRatio;
    const topWallH = (railRightTopX - railLeftTopX) * (9 / 16);
    // Ensure the far-end wall + truss gate sit completely inside the visible screen below top HUD (~14%)
    const trackTopY = Math.min(
      visibleTopY + visibleH * 0.58,
      Math.max(visibleTopY + visibleH * 0.48, visibleTopY + topWallH + visibleH * 0.14),
    );
    const frontFloorY = visibleBottomY;
    const railLeftBotX = 0;
    const railRightBotX = canvasW;
    return {
      cx,
      trackTopY,
      frontFloorY,
      visibleTopY,
      visibleH,
      railLeftTopX,
      railRightTopX,
      railLeftBotX,
      railRightBotX,
    };
  }

  /**
   * Renders the classic Fuji TV Brain Wall studio backdrop matching the reference:
   * - Wide yellow semi-transparent runway with dashed center line
   * - White/silver outer track rails & starting truss gate resting on trackTopY
   * - Red "PLAY AREA" mat at the front bottom
   */
  public renderStudioEnvironment(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    nowMs: number,
    accentColor: string,
    kickPulse: number,
    isDuo = false,
  ): void {
    const {
      cx,
      trackTopY,
      frontFloorY,
      visibleH,
      railLeftTopX,
      railRightTopX,
      railLeftBotX,
      railRightBotX,
    } = this.getRunwayGeometry(canvasW, canvasH, isDuo, ctx.canvas);
    const cacheKey = `${canvasW}x${canvasH}_${Math.round(frontFloorY)}_${accentColor}_${isDuo}`;
    if (cacheKey !== this.studioCacheKey) {
      this.studioCacheKey = cacheKey;
      this.studioCacheCanvas.width = canvasW;
      this.studioCacheCanvas.height = canvasH;
      const sctx = this.studioCacheCtx;
      const poolTopY = canvasH * 0.78;

      // 1. Studio ceiling vignette
      const topGrad = sctx.createLinearGradient(0, 0, 0, canvasH * 0.26);
      topGrad.addColorStop(0, 'rgba(9, 14, 28, 0.72)');
      topGrad.addColorStop(1, 'rgba(9, 14, 28, 0)');
      sctx.fillStyle = topGrad;
      sctx.fillRect(0, 0, canvasW, canvasH * 0.26);

      // 4. Subtle turquoise pool flanks outside the runway
      const poolGrad = sctx.createLinearGradient(0, poolTopY - 30, 0, canvasH);
      poolGrad.addColorStop(0, 'rgba(6, 182, 212, 0.22)');
      poolGrad.addColorStop(1, 'rgba(14, 116, 144, 0.42)');
      sctx.fillStyle = poolGrad;
      sctx.fillRect(0, poolTopY - 20, canvasW, canvasH - (poolTopY - 20));

      // Yellow semi-transparent runway floor (matching the Brain Wall reference!)
      const runwayGrad = sctx.createLinearGradient(0, trackTopY, 0, canvasH);
      runwayGrad.addColorStop(0, 'rgba(250, 204, 21, 0.36)');
      runwayGrad.addColorStop(1, 'rgba(234, 179, 8, 0.48)');
      sctx.fillStyle = runwayGrad;
      sctx.beginPath();
      sctx.moveTo(railLeftTopX, trackTopY);
      sctx.lineTo(railRightTopX, trackTopY);
      sctx.lineTo(railRightBotX, canvasH);
      sctx.lineTo(railLeftBotX, canvasH);
      sctx.closePath();
      sctx.fill();

      // Dashed center line down the yellow runway
      sctx.save();
      sctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      sctx.lineWidth = 3;
      sctx.setLineDash([16, 14]);
      sctx.beginPath();
      sctx.moveTo(cx, trackTopY);
      sctx.lineTo(cx, canvasH * 0.87);
      sctx.stroke();
      sctx.restore();

      // White/silver 3D side track curbs
      const drawRail = (topX: number, botX: number, side: -1 | 1) => {
        sctx.fillStyle = 'rgba(241, 245, 249, 0.45)';
        sctx.beginPath();
        sctx.moveTo(topX, trackTopY);
        sctx.lineTo(topX + side * 12, trackTopY);
        sctx.lineTo(botX + side * 28, canvasH);
        sctx.lineTo(botX, canvasH);
        sctx.closePath();
        sctx.fill();

        sctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        sctx.lineWidth = 3;
        sctx.beginPath();
        sctx.moveTo(topX, trackTopY);
        sctx.lineTo(botX, canvasH);
        sctx.stroke();

        sctx.strokeStyle = accentColor;
        sctx.lineWidth = 2;
        sctx.beginPath();
        sctx.moveTo(topX + side * 6, trackTopY);
        sctx.lineTo(botX + side * 14, canvasH);
        sctx.stroke();
      };
      drawRail(railLeftTopX, railLeftBotX, -1);
      drawRail(railRightTopX, railRightBotX, 1);

      // 5. Red "PLAY AREA" mat at front (wide enough for 2 players in Duo mode!)
      const deckW = canvasW * (isDuo ? 0.90 : 0.66);
      const deckX = cx - deckW / 2;
      const deckY = frontFloorY - visibleH * 0.12;
      sctx.fillStyle = 'rgba(220, 38, 38, 0.55)';
      sctx.beginPath();
      sctx.moveTo(deckX + 22, deckY);
      sctx.lineTo(deckX + deckW - 22, deckY);
      sctx.lineTo(deckX + deckW, frontFloorY);
      sctx.lineTo(deckX, frontFloorY);
      sctx.closePath();
      sctx.fill();

      sctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      sctx.lineWidth = 3;
      sctx.beginPath();
      sctx.moveTo(deckX + 22, deckY);
      sctx.lineTo(deckX + deckW - 22, deckY);
      sctx.stroke();

      sctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
      sctx.font = '900 20px ui-monospace, SFMono-Regular, monospace';
      sctx.textAlign = 'center';
      sctx.fillText('PLAY AREA', cx, frontFloorY - visibleH * 0.045);
    }

    ctx.save();
    // Single fast blit of cached static studio backdrop
    ctx.drawImage(this.studioCacheCanvas, 0, 0);

    // 2. Sweeping TV Studio Spotlights
    const beamSway = Math.sin(nowMs * 0.0014) * 0.12;
    const drawSpotlight = (originX: number, baseAngle: number, color: string) => {
      ctx.save();
      ctx.translate(originX, 0);
      ctx.rotate(baseAngle + beamSway);
      const beamGrad = ctx.createLinearGradient(0, 0, 0, canvasH * 0.85);
      beamGrad.addColorStop(0, color);
      beamGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(-14, 0);
      ctx.lineTo(14, 0);
      ctx.lineTo(130, canvasH * 0.85);
      ctx.lineTo(-130, canvasH * 0.85);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    drawSpotlight(canvasW * 0.12, -0.35, 'rgba(244, 114, 182, 0.14)');
    drawSpotlight(canvasW * 0.88, 0.35, 'rgba(56, 189, 248, 0.14)');

    // 3. Starting White Truss Gate sitting directly on trackTopY
    const gateW = (railRightTopX - railLeftTopX) * kickPulse;
    const gateH = gateW * (9 / 16);
    const gateX = cx - gateW / 2;
    const gateY = trackTopY - gateH;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(gateX - 10, gateY - 8, gateW + 20, gateH + 8);
    // Side truss ladder bars
    ctx.lineWidth = 2;
    for (let r = 1; r <= 4; r++) {
      const ry = gateY + (gateH * r) / 5;
      ctx.beginPath();
      ctx.moveTo(gateX - 10, ry);
      ctx.lineTo(gateX, ry);
      ctx.moveTo(gateX + gateW, ry);
      ctx.lineTo(gateX + gateW + 10, ry);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Pre-renders the Brain Wall styrofoam-brick wall with cutout hole,
   * 3D inner thickness shadow/bevel, chisel marks, and hazard base stripe.
   */
  public prepareWallTexture(
    question: StageQuestion,
    stageCfg: StageConfig,
    isMirroredSabotage = false,
  ): void {
    const key = `${question.id}_${stageCfg.stage}_${isMirroredSabotage}`;
    if (key === this.cachedWallKey) return;
    this.cachedWallKey = key;

    const w = this.wallCanvas.width;
    const h = this.wallCanvas.height;
    const ctx = this.wallCtx;

    ctx.clearRect(0, 0, w, h);

    // 1. Classic Pink Brain Wall (Stages 1-11) or Golden-Yellow Brain Wall (Stages 12-16)
    const isGoldWall = stageCfg.stage >= 12;
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    if (isGoldWall) {
      grad.addColorStop(0, '#fde047');
      grad.addColorStop(0.5, '#facc15');
      grad.addColorStop(1, '#eab308');
    } else {
      grad.addColorStop(0, '#f472b6');
      grad.addColorStop(0.5, '#e15b86');
      grad.addColorStop(1, '#db4a78');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 2. Cut out hole on front wallCanvas
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    drawHoleShapes(ctx, question.shapes, w, h, 0);
    ctx.restore();

    // 3. White metal truss frame around the pink wall (just like the TV show!)
    ctx.save();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    ctx.restore();

    // 4. Prepare 3D Extruded Depth Layer (styrofoam thickness matching wall color, hole cut out!)
    const dCtx = this.wallDepthCtx;
    dCtx.clearRect(0, 0, w, h);
    dCtx.fillStyle = isGoldWall ? '#fef08a' : '#fbcfe8';
    dCtx.fillRect(0, 0, w, h);
    dCtx.save();
    dCtx.globalCompositeOperation = 'destination-out';
    dCtx.fillStyle = '#000';
    drawHoleShapes(dCtx, question.shapes, w, h, 0);
    dCtx.restore();
  }

  public renderApproachingWall(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    scale: number,
    _kickPulse: number,
    accentColor: string,
    isMissFreeze = false,
    isDuo = false,
  ): void {
    const {
      trackTopY,
      frontFloorY,
      railLeftTopX,
      railRightTopX,
      railLeftBotX,
      railRightBotX,
    } = this.getRunwayGeometry(canvasW, canvasH, isDuo, ctx.canvas);

    // Map scale [0.20..1.00] -> smooth 3D perspective progress t [0..1] (never overshoot past bottom edge)
    const rawT = Math.max(0, Math.min(1.0, (scale - 0.2) / 0.8));
    const t = rawT * (0.45 + 0.55 * rawT);
    const lx = railLeftTopX + t * (railLeftBotX - railLeftTopX);
    const rx = railRightTopX + t * (railRightBotX - railRightTopX);
    const w = rx - lx;
    const h = w * (9 / 16);
    const bottomY = trackTopY + t * (frontFloorY - trackTopY);
    const x = lx;
    const y = bottomY - h;

    ctx.save();

    // 1. Faint runway floor reflection when wall is still far away (fades out as it approaches)
    if (!isMissFreeze && rawT < 0.72 && bottomY < canvasH) {
      const reflAlpha = 0.24 * (1 - rawT / 0.72);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, bottomY, canvasW, canvasH - bottomY);
      ctx.clip();
      ctx.globalAlpha = reflAlpha;
      ctx.translate(x, bottomY);
      ctx.scale(1, -0.38);
      ctx.drawImage(this.wallCanvas, 0, -h, w, h);
      ctx.restore();
    }

    // 2. Multi-layer stacked 3D depth extrusion (2 layers on mobile to save GPU fill-rate, 4 on desktop)
    const totalDepth = Math.max(6, 26 * (0.28 + t * 0.72));
    const depthLayers = this.isMobile ? 2 : 4;
    for (let layer = depthLayers; layer >= 1; layer--) {
      const frac = layer / depthLayers;
      ctx.globalAlpha = Math.min(0.92, (0.48 + (depthLayers - layer) * 0.22) * (0.78 + t * 0.22));
      ctx.drawImage(
        this.wallDepthCanvas,
        x - totalDepth * 0.48 * frac,
        y - totalDepth * 0.56 * frac,
        w,
        h,
      );
    }

    // 3. Front pink wall face
    ctx.globalAlpha = Math.min(0.97, 0.82 + t * 0.15);
    ctx.drawImage(this.wallCanvas, x, y, w, h);

    // 4. Border & final-sprint pulsing glow
    if (isMissFreeze) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 8;
      ctx.strokeRect(x, y, w, h);
    } else {
      if (rawT >= 0.65) {
        const sprint = (rawT - 0.65) / 0.35;
        const pulse = 0.55 + 0.45 * Math.sin(performance.now() * 0.025);
        ctx.save();
        ctx.globalAlpha = (0.35 + 0.5 * sprint) * pulse;
        ctx.strokeStyle = sprint > 0.55 ? '#fb7185' : '#fde047';
        ctx.lineWidth = 6 + sprint * 12 * pulse;
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
      }
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = Math.max(2, 5 * (0.3 + t * 0.7));
      ctx.strokeRect(x, y, w, h);
    }
    ctx.restore();
  }

  public renderCollisionOverlay(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    collisionMask: Uint8Array,
  ): void {
    const imgData = this.collisionImageData;
    const data = imgData.data;
    data.fill(0);
    for (let i = 0; i < collisionMask.length; i++) {
      if (collisionMask[i] === 1) {
        const p = i * 4;
        data[p] = 239;
        data[p + 1] = 40;
        data[p + 2] = 40;
        data[p + 3] = 225;
      }
    }
    this.collisionCtx.putImageData(imgData, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.collisionCanvas, 0, 0, canvasW, canvasH);
    ctx.restore();
  }

  public renderNextPreview(
    canvas: HTMLCanvasElement,
    question: StageQuestion | null,
    accentColor: string,
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (!question) return;

    ctx.fillStyle = '#e15b86';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    drawHoleShapes(ctx, question.shapes, w, h, 0);
    ctx.restore();

    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
  }

  public renderOrbs(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    orbs: OrbItem[],
    currentScale: number,
    nowMs: number,
  ): void {
    for (const orb of orbs) {
      if (orb.hit) continue;
      if (currentScale < orb.spawnScale || currentScale > orb.expireScale) continue;

      const x = orb.nx * canvasW;
      const y = orb.ny * canvasH;
      const r = orb.nr * canvasH;

      const lifeRatio = Math.max(
        0,
        Math.min(1, (orb.expireScale - currentScale) / (orb.expireScale - orb.spawnScale)),
      );

      let coreColor = '#fbbf24';
      let glowColor = 'rgba(251, 191, 36, 0.6)';
      let icon = '★';
      if (orb.kind === 'green_shield') {
        coreColor = '#22c55e';
        glowColor = 'rgba(34, 197, 94, 0.6)';
        icon = '+HP';
      } else if (orb.kind === 'purple_sabotage') {
        coreColor = '#a855f7';
        glowColor = 'rgba(168, 85, 247, 0.65)';
        icon = '⚡';
      } else if (orb.kind === 'red_decoy') {
        coreColor = '#ef4444';
        glowColor = 'rgba(239, 68, 68, 0.7)';
        icon = '✕';
      } else if (orb.kind === 'bomb_trap') {
        coreColor = '#1e293b';
        glowColor = 'rgba(239, 68, 68, 0.9)';
        icon = '💣';
      }

      const pulse = 1 + (orb.kind === 'bomb_trap' ? 0.12 * Math.sin(nowMs * 0.022) : 0.08 * Math.sin(nowMs * 0.012));

      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r * (1.1 + lifeRatio * 0.55), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lifeRatio);
      ctx.strokeStyle = orb.kind === 'bomb_trap' ? '#ef4444' : coreColor;
      ctx.lineWidth = 4;
      ctx.stroke();

      // Lightweight outer halo instead of GPU-heavy shadowBlur
      ctx.save();
      ctx.globalAlpha = 0.28;
      ctx.beginPath();
      ctx.arc(x, y, r * pulse * 1.32, 0, Math.PI * 2);
      ctx.fillStyle = glowColor;
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(x, y, r * pulse, 0, Math.PI * 2);
      ctx.fillStyle = coreColor;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = orb.kind === 'bomb_trap' ? '#ef4444' : '#ffffff';
      ctx.stroke();

      ctx.fillStyle = orb.kind === 'bomb_trap' ? '#ffffff' : '#0f172a';
      ctx.font = `900 ${Math.round(r * (orb.kind === 'bomb_trap' ? 0.95 : 0.75))}px ui-monospace, SFMono-Regular, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(icon, x, y + 1);
      ctx.restore();
    }
  }

  /**
   * Renders billowing smoke over the victim's half of the screen during Duo Versus smoke_screen attack.
   */
  public renderSmokeScreen(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    targetSide: 'p1' | 'p2',
    nowMs: number,
    wallScale: number,
  ): void {
    const xStart = targetSide === 'p1' ? 0 : canvasW * 0.5;
    const halfW = canvasW * 0.5;
    // Thickest while wall approaches (0.20..0.76), then gently clears near 0.92 so victim has a split-second reaction
    const fadeOut = wallScale > 0.76 ? Math.max(0.28, 1 - (wallScale - 0.76) / 0.24) : 1.0;

    ctx.save();
    ctx.beginPath();
    ctx.rect(xStart, 0, halfW, canvasH);
    ctx.clip();

    ctx.fillStyle = `rgba(15, 23, 42, ${0.42 * fadeOut})`;
    ctx.fillRect(xStart, 0, halfW, canvasH);

    // Layered drifting smoke clouds using pre-rendered sprite
    ctx.globalAlpha = fadeOut;
    const cloudCount = this.isMobile ? 9 : 14;
    for (let i = 0; i < cloudCount; i++) {
      const t = nowMs * 0.0009 + i * 1.37;
      const px = xStart + ((i * 0.19 + Math.sin(t * 0.9 + i) * 0.12 + 1) % 1) * halfW;
      const py = ((i * 0.14 + Math.cos(t * 0.7 + i * 0.8) * 0.10 + 1) % 0.82) * canvasH + canvasH * 0.08;
      const radius = canvasH * (0.17 + (i % 3) * 0.055) * (0.92 + 0.08 * Math.sin(t * 2));
      ctx.drawImage(this.smokePuffCanvas, px - radius, py - radius, radius * 2, radius * 2);
    }
    ctx.restore();
  }

  /**
   * Shows a bold Chinese warning on the victim's half of the screen so they know what attack is coming.
   */
  public renderVictimSabotageWarning(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    targetSide: 'p1' | 'p2',
    attackLabels: string[],
    nowMs: number,
  ): void {
    if (attackLabels.length === 0) return;
    const cx = targetSide === 'p1' ? canvasW * 0.25 : canvasW * 0.75;
    const topY = canvasH * 0.18;
    const pulse = 0.88 + 0.12 * Math.sin(nowMs * 0.015);
    const boxW = Math.min(canvasW * 0.42, 340);
    const boxH = 38 + attackLabels.length * 24;

    ctx.save();
    ctx.translate(cx, topY);
    ctx.scale(pulse, pulse);

    ctx.fillStyle = 'rgba(127, 29, 29, 0.88)';
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-boxW / 2, 0, boxW, boxH, 12);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fde047';
    ctx.font = '900 14px system-ui, "Noto Sans TC", sans-serif';
    ctx.fillText(`⚠️ ${targetSide.toUpperCase()} 即將遭受攻擊`, 0, 18);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 18px system-ui, "Noto Sans TC", sans-serif';
    attackLabels.forEach((lbl, idx) => {
      ctx.fillText(lbl, 0, 42 + idx * 24);
    });
    ctx.restore();
  }

  /**
   * Flashy Arcade-style damage popup on the victim's half of the screen showing exact HP lost from sabotage.
   */
  public renderArcadeDamagePopup(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    targetSide: 'p1' | 'p2',
    damage: number,
    reason: string,
    startMs: number,
    untilMs: number,
    nowMs: number,
  ): void {
    const cx = targetSide === 'p1' ? canvasW * 0.25 : canvasW * 0.75;
    const cy = canvasH * 0.41;
    const elapsed = Math.max(0, nowMs - startMs);
    const remaining = Math.max(0, untilMs - nowMs);
    const alpha = remaining < 350 ? remaining / 350 : 1;

    // Arcade spring overshoot pop + impact jitter
    const popScale =
      elapsed < 160
        ? 1.7 - (elapsed / 160) * 0.7
        : 1.0 + Math.sin(nowMs * 0.024) * 0.035;
    const jitterX = elapsed < 260 ? Math.sin(nowMs * 0.14) * 5 : 0;
    const jitterY = elapsed < 260 ? Math.cos(nowMs * 0.17) * 4 : 0;
    const floatY = -Math.min(22, elapsed * 0.01);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx + jitterX, cy + jitterY + floatY);
    ctx.scale(popScale, popScale);

    // 1. Rotating arcade comic starburst behind the HP loss number
    const spikes = 10;
    const outerR = Math.min(canvasW * 0.18, 150);
    const innerR = outerR * 0.56;
    const rot = nowMs * 0.0022;
    ctx.save();
    ctx.rotate(rot);
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i * Math.PI) / spikes;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    const burstGrad = ctx.createRadialGradient(0, 0, 8, 0, 0, outerR);
    burstGrad.addColorStop(0, 'rgba(253, 224, 71, 0.88)');
    burstGrad.addColorStop(0.55, 'rgba(239, 68, 68, 0.78)');
    burstGrad.addColorStop(1, 'rgba(153, 27, 27, 0)');
    ctx.fillStyle = burstGrad;
    ctx.fill();
    ctx.restore();

    // 2. Tilted neon arcade banner showing who sabotaged them
    ctx.save();
    ctx.rotate(-0.045);
    const bannerW = Math.min(canvasW * 0.42, 310);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-bannerW / 2, -68, bannerW, 32, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fde047';
    ctx.font = '900 15px system-ui, "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(reason, 0, -52);
    ctx.restore();

    // 3. Giant Arcade "-XX HP" number
    const dmgText = `-${damage} HP`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 58px "Russo One", "Chakra Petch", monospace';
    ctx.lineWidth = 11;
    ctx.strokeStyle = '#090e1a';
    ctx.strokeText(dmgText, 0, 8);

    const numGrad = ctx.createLinearGradient(0, -24, 0, 34);
    numGrad.addColorStop(0, '#ffffff');
    numGrad.addColorStop(0.35, '#fde047');
    numGrad.addColorStop(0.7, '#f97316');
    numGrad.addColorStop(1, '#ef4444');
    ctx.fillStyle = numGrad;
    ctx.fillText(dmgText, 0, 8);

    ctx.restore();
  }

  public spawnShockwave(x: number, y: number, maxRadius: number, color: string): void {
    this.shockwaves.push({
      x,
      y,
      radius: 24,
      maxRadius,
      color,
      life: 0,
      maxLife: 28,
    });
  }

  public spawnParticles(
    x: number,
    y: number,
    count: number,
    colors: string[],
    speed = 5,
    kind: 'debris' | 'splash' | 'star' = 'debris',
  ): void {
    for (let i = 0; i < count; i++) {
      const angle =
        kind === 'splash'
          ? -Math.PI * 0.15 - Math.random() * Math.PI * 0.7
          : Math.random() * Math.PI * 2;
      const spd = (0.4 + Math.random() * 0.95) * speed;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - (kind === 'splash' ? 4 : 2.2),
        size: kind === 'splash' ? 5 + Math.random() * 8 : 5 + Math.random() * 8,
        color: colors[i % colors.length],
        alpha: 1,
        life: 0,
        maxLife: 28 + Math.random() * 26,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.28,
        kind,
      });
    }
  }

  public updateAndDrawParticles(ctx: CanvasRenderingContext2D): void {
    // Draw expanding shockwave rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.life++;
      if (sw.life >= sw.maxLife) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      const p = sw.life / sw.maxLife;
      const eased = 1 - Math.pow(1 - p, 3);
      const r = sw.radius + (sw.maxRadius - sw.radius) * eased;
      ctx.save();
      ctx.globalAlpha = (1 - p) * 0.9;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = Math.max(2, 14 * (1 - p));
      ctx.shadowColor = sw.color;
      ctx.shadowBlur = 20;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life++;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.kind === 'splash' ? 0.32 : 0.24;
      p.rot += p.vrot;
      p.alpha = 1 - p.life / p.maxLife;

      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      ctx.fillStyle = p.color;
      if (p.kind === 'splash') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.55, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'star') {
        ctx.rotate(p.rot);
        ctx.beginPath();
        const s = p.size * 0.85;
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.35, -s * 0.35);
        ctx.lineTo(s, 0);
        ctx.lineTo(s * 0.35, s * 0.35);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.35, s * 0.35);
        ctx.lineTo(-s, 0);
        ctx.lineTo(-s * 0.35, -s * 0.35);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.75);
      }
      ctx.restore();
    }
  }

  public renderZoomCountdown(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    digitText: string,
    digitProgress: number, // 0..1 within the current 1-second digit
    subStageLabel: string,
  ): void {
    const cx = canvasW * 0.5;
    // Place countdown over the lower runway so the far-away wall & hole silhouette remain 100% visible
    const cy = canvasH * 0.72;

    // Smooth spring-bounce ease-out zoom from far (0.28) to near (1.18)
    const p = Math.min(1, digitProgress);
    const eased = p < 0.7 ? (1 - Math.pow(1 - p / 0.7, 2.5)) * 1.08 : 1.08 - ((p - 0.7) / 0.3) * 0.08;
    const zoomScale = 0.28 + eased * 0.90;
    const alpha = digitProgress > 0.85 ? Math.max(0.15, (1 - digitProgress) / 0.15) : 1.0;

    ctx.save();
    // Clean large (question / 10) header banner near top edge, above the far wall
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    const bannerW = 210;
    const bannerH = 44;
    const bannerY = Math.max(8, canvasH * 0.03);
    ctx.beginPath();
    ctx.roundRect(cx - bannerW / 2, bannerY, bannerW, bannerH, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fde047';
    ctx.font = '900 28px "Russo One", "Chakra Petch", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(subStageLabel, cx, bannerY + bannerH / 2);

    // Giant zooming 3 - 2 - 1 digit from far to near!
    ctx.translate(cx, cy);
    ctx.scale(zoomScale, zoomScale);
    ctx.globalAlpha = alpha;

    ctx.shadowColor = 'rgba(251, 191, 36, 0.95)';
    ctx.shadowBlur = 28;
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#090e1a';
    ctx.font = '900 132px "Russo One", "Chakra Petch", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeText(digitText, 0, 0);

    const grad = ctx.createLinearGradient(0, -80, 0, 80);
    grad.addColorStop(0, '#fef08a');
    grad.addColorStop(0.5, '#fbbf24');
    grad.addColorStop(1, '#f97316');
    ctx.fillStyle = grad;
    ctx.fillText(digitText, 0, 0);
    ctx.restore();
  }

  public renderStageBreakCircle(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    stageNum: number,
    target: StartButtonTarget,
    isHit: boolean,
    progress: number, // 0..1
  ): void {
    const bx = target.nx * canvasW;
    const by = target.ny * canvasH;
    const br = target.nr * canvasH;

    ctx.save();
    ctx.shadowColor = isHit ? 'rgba(74, 222, 128, 0.95)' : 'rgba(251, 191, 36, 0.85)';
    ctx.shadowBlur = 24;

    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fillStyle = isHit ? 'rgba(34, 197, 94, 0.88)' : 'rgba(245, 158, 11, 0.78)';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    if (progress > 0) {
      ctx.beginPath();
      ctx.arc(bx, by, br + 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, progress));
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 7;
      ctx.stroke();
    }

    ctx.shadowBlur = 0;
    ctx.fillStyle = '#090e1a';
    ctx.font = `900 ${Math.round(br * 0.34)}px "Russo One", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isHit ? `進入 S${stageNum}!` : `碰觸 3 秒`, bx, by - 8);
    ctx.font = `800 ${Math.round(br * 0.24)}px system-ui, sans-serif`;
    ctx.fillText(`下一關 Stage ${stageNum}`, bx, by + 16);
    ctx.restore();
  }

  public renderCalibrationGuides(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    isDuo: boolean,
    readyProgress: number,
    hint?: string,
    targets?: StartButtonTarget[],
    hits?: boolean[],
  ): void {
    ctx.save();
    const drawGuide = (cxNorm: number, label: string, color: string) => {
      const cx = cxNorm * canvasW;
      const boxW = canvasW * (isDuo ? 0.38 : 0.48);
      const boxH = canvasH * 0.80;
      const bx = cx - boxW / 2;
      const by = canvasH * 0.10;

      ctx.strokeStyle = readyProgress > 0.05 ? '#4ade80' : color;
      ctx.lineWidth = 4;
      ctx.setLineDash([12, 8]);
      ctx.strokeRect(bx, by, boxW, boxH);
      ctx.setLineDash([]);

      const shapes: HoleShape[] = [
        { type: 'circle', cx: cxNorm, cy: 0.25, r: 0.065 },
        { type: 'capsule', x1: cxNorm, y1: 0.33, x2: cxNorm, y2: 0.58, r: 0.075 },
        { type: 'capsule', x1: cxNorm - 0.05, y1: 0.35, x2: cxNorm - 0.13, y2: 0.22, r: 0.036 },
        { type: 'capsule', x1: cxNorm + 0.05, y1: 0.35, x2: cxNorm + 0.13, y2: 0.22, r: 0.036 },
        { type: 'capsule', x1: cxNorm - 0.03, y1: 0.58, x2: cxNorm - 0.04, y2: 0.86, r: 0.044 },
        { type: 'capsule', x1: cxNorm + 0.03, y1: 0.58, x2: cxNorm + 0.04, y2: 0.86, r: 0.044 },
      ];
      ctx.fillStyle = readyProgress > 0.05 ? 'rgba(74, 222, 128, 0.22)' : 'rgba(255, 255, 255, 0.15)';
      drawHoleShapes(ctx, shapes, canvasW, canvasH, 0);

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 20px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, cx, by - 10);
    };

    if (isDuo) {
      drawGuide(0.26, 'P1 左側區 (全身入鏡)', '#38bdf8');
      drawGuide(0.74, 'P2 右側區 (全身入鏡)', '#f472b6');
    } else {
      drawGuide(0.5, '全身站入框內並雙手觸碰高處開始鍵 2 秒', '#fbbf24');
    }

    // Draw High Start Buttons!
    if (targets && hits) {
      targets.forEach((btn, i) => {
        const bx = btn.nx * canvasW;
        const by = btn.ny * canvasH;
        const br = btn.nr * canvasH;
        const isHit = hits[i];

        ctx.save();
        ctx.shadowColor = isHit ? 'rgba(74, 222, 128, 0.9)' : 'rgba(251, 191, 36, 0.8)';
        ctx.shadowBlur = 18;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fillStyle = isHit ? 'rgba(34, 197, 94, 0.85)' : 'rgba(245, 158, 11, 0.72)';
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        // Circular 2s hold progress ring when all buttons are touched
        if (readyProgress > 0) {
          ctx.beginPath();
          ctx.arc(bx, by, br + 7, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, readyProgress));
          ctx.strokeStyle = '#4ade80';
          ctx.lineWidth = 5;
          ctx.stroke();
        }

        ctx.shadowBlur = 0;
        ctx.fillStyle = '#0f172a';
        ctx.font = `900 ${Math.round(br * 0.44)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(isHit ? '✓ OK' : btn.label, bx, by);
        ctx.restore();
      });
    }

    if (hint) {
      ctx.fillStyle = readyProgress > 0.05 ? '#4ade80' : '#fde047';
      ctx.font = '800 20px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(hint, canvasW / 2, canvasH * 0.88);
    }

    if (readyProgress > 0) {
      const barW = canvasW * 0.44;
      const barH = 18;
      const barX = (canvasW - barW) / 2;
      const barY = canvasH * 0.91;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.fillRect(barX, barY, barW, barH);
      ctx.fillStyle = '#4ade80';
      ctx.fillRect(barX + 2, barY + 2, (barW - 4) * Math.min(1, readyProgress), barH - 4);
    }
    ctx.restore();
  }
}
