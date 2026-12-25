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
  kind?: 'debris' | 'splash';
}

export class WallRenderer {
  private wallCanvas: HTMLCanvasElement;
  private wallCtx: CanvasRenderingContext2D;
  private wallDepthCanvas: HTMLCanvasElement;
  private wallDepthCtx: CanvasRenderingContext2D;
  private collisionCanvas: HTMLCanvasElement;
  private collisionCtx: CanvasRenderingContext2D;
  private cachedWallKey = '';

  public particles: Particle[] = [];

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
  }

  /**
   * Renders the iconic Brain Wall / Hole in the Wall TV studio backdrop:
   * - Sweeping studio spotlights & neon truss arch
   * - Perspective metallic track rails leading from back arch to front deck
   * - Turquoise swimming pool with animated ripples at the bottom
   * - Player standing deck platform
   */
  public renderStudioEnvironment(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    nowMs: number,
    accentColor: string,
    kickPulse: number,
  ): void {
    const cx = canvasW * 0.5;
    const horizonY = canvasH * 0.24;
    const poolTopY = canvasH * 0.80;

    ctx.save();

    // 1. Studio ceiling / side vignette framing (keeps center 80% clear for camera)
    const topGrad = ctx.createLinearGradient(0, 0, 0, canvasH * 0.28);
    topGrad.addColorStop(0, 'rgba(9, 14, 28, 0.85)');
    topGrad.addColorStop(1, 'rgba(9, 14, 28, 0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, canvasW, canvasH * 0.28);

    // 2. Sweeping TV Studio Spotlights from top corners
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
    drawSpotlight(canvasW * 0.12, -0.35, 'rgba(56, 189, 248, 0.14)');
    drawSpotlight(canvasW * 0.88, 0.35, 'rgba(244, 114, 182, 0.14)');

    // 3. Distant Studio Arch (where the wall emerges at scale 0.2)
    const archW = canvasW * 0.24 * kickPulse;
    const archH = canvasH * 0.24 * kickPulse;
    const archX = cx - archW / 2;
    const archY = horizonY - archH * 0.45;
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.55;
    ctx.strokeRect(archX, archY, archW, archH);
    ctx.globalAlpha = 1;

    // 4. 3D Perspective Runway / Track (from distant arch to front deck)
    const railLeftTopX = cx - canvasW * 0.12;
    const railRightTopX = cx + canvasW * 0.12;
    const railLeftBotX = canvasW * 0.10;
    const railRightBotX = canvasW * 0.90;
    const trackTopY = horizonY + archH * 0.55;

    // Turquoise Swimming Pool flanking & below the runway
    const poolGrad = ctx.createLinearGradient(0, poolTopY - 40, 0, canvasH);
    poolGrad.addColorStop(0, 'rgba(6, 182, 212, 0.35)');
    poolGrad.addColorStop(0.5, 'rgba(14, 116, 144, 0.62)');
    poolGrad.addColorStop(1, 'rgba(15, 23, 42, 0.85)');
    ctx.fillStyle = poolGrad;
    ctx.fillRect(0, poolTopY - 30, canvasW, canvasH - (poolTopY - 30));

    // Animated water ripples
    ctx.strokeStyle = 'rgba(165, 243, 252, 0.38)';
    ctx.lineWidth = 2;
    for (let r = 0; r < 4; r++) {
      const ry = poolTopY - 12 + r * 24;
      ctx.beginPath();
      for (let x = 0; x <= canvasW; x += 32) {
        const wave = Math.sin(x * 0.02 + nowMs * 0.004 + r * 1.5) * 3;
        if (x === 0) ctx.moveTo(x, ry + wave);
        else ctx.lineTo(x, ry + wave);
      }
      ctx.stroke();
    }

    // Raised 3D Perspective Runway Surface (semi-transparent so player legs stay visible)
    const runwayGrad = ctx.createLinearGradient(0, trackTopY, 0, canvasH);
    runwayGrad.addColorStop(0, 'rgba(30, 41, 59, 0.45)');
    runwayGrad.addColorStop(1, 'rgba(15, 23, 42, 0.65)');
    ctx.fillStyle = runwayGrad;
    ctx.beginPath();
    ctx.moveTo(railLeftTopX, trackTopY);
    ctx.lineTo(railRightTopX, trackTopY);
    ctx.lineTo(railRightBotX, canvasH);
    ctx.lineTo(railLeftBotX, canvasH);
    ctx.closePath();
    ctx.fill();

    // Animated runway speed chevrons & sleepers
    const scroll = (nowMs * 0.0024) % 1;
    for (let i = 0; i < 8; i++) {
      const t = (i / 8 + scroll / 8) % 1;
      const persp = t * t;
      const y = trackTopY + persp * (canvasH - trackTopY);
      const lx = railLeftTopX + persp * (railLeftBotX - railLeftTopX);
      const rx = railRightTopX + persp * (railRightBotX - railRightTopX);

      ctx.strokeStyle = `rgba(251, 191, 36, ${0.18 + persp * 0.45})`;
      ctx.lineWidth = 2 + persp * 3;
      ctx.beginPath();
      ctx.moveTo(lx + 10, y);
      ctx.lineTo(cx, y + 10 * persp);
      ctx.lineTo(rx - 10, y);
      ctx.stroke();
    }

    // Twin 3D Metallic Track Rails & Elevated Walkway Side Walls
    const drawRail = (topX: number, botX: number, side: -1 | 1) => {
      // 3D vertical drop-off side wall of the elevated walkway into the pool
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.beginPath();
      ctx.moveTo(topX, trackTopY + 6);
      ctx.lineTo(botX, canvasH);
      ctx.lineTo(botX + side * 34, canvasH);
      ctx.lineTo(topX + side * 12, trackTopY + 12);
      ctx.closePath();
      ctx.fill();

      // Raised 3D rail top surface
      ctx.fillStyle = 'rgba(71, 85, 105, 0.92)';
      ctx.beginPath();
      ctx.moveTo(topX, trackTopY);
      ctx.lineTo(topX + side * 10, trackTopY);
      ctx.lineTo(botX + side * 26, canvasH);
      ctx.lineTo(botX, canvasH);
      ctx.closePath();
      ctx.fill();

      // Bright metallic rail top edge
      ctx.strokeStyle = '#f1f5f9';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(topX, trackTopY);
      ctx.lineTo(botX, canvasH);
      ctx.stroke();

      // 3D Guardrail posts along the walkway
      for (let p = 1; p <= 5; p++) {
        const pt = (p / 5) * (p / 5);
        const px = topX + pt * (botX - topX) + side * (4 + pt * 10);
        const py = trackTopY + pt * (canvasH - trackTopY);
        const postH = 12 + pt * 26;
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2 + pt * 2;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px, py - postH);
        ctx.stroke();
      }

      // Glowing accent guide line
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(topX + side * 5, trackTopY);
      ctx.lineTo(botX + side * 14, canvasH);
      ctx.stroke();
    };
    drawRail(railLeftTopX, railLeftBotX, -1);
    drawRail(railRightTopX, railRightBotX, 1);

    // 6. Player Standing Stage Deck (center front platform with yellow/red studio trim)
    const deckW = canvasW * 0.56;
    const deckX = cx - deckW / 2;
    const deckY = canvasH * 0.87;
    ctx.fillStyle = 'rgba(30, 41, 59, 0.84)';
    ctx.beginPath();
    ctx.moveTo(deckX + 24, deckY);
    ctx.lineTo(deckX + deckW - 24, deckY);
    ctx.lineTo(deckX + deckW, canvasH);
    ctx.lineTo(deckX, canvasH);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(deckX + 24, deckY);
    ctx.lineTo(deckX + deckW - 24, deckY);
    ctx.stroke();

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

    // 1. Light-to-medium gray styrofoam/stone base (avoids pitch black edge confusion)
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#b0b8c4');
    grad.addColorStop(0.5, stageCfg.wallTint);
    grad.addColorStop(1, '#717a88');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 2. Brick / Styrofoam block mortar grid
    ctx.save();
    const rows = 9;
    const cols = 12;
    const rowH = h / rows;
    const colW = w / cols;
    const seed = question.chiselSeed;

    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 0 ? 0 : colW * 0.5;
      for (let c = -1; c <= cols; c++) {
        const bx = c * colW + offset;
        const by = r * rowH;
        const shade = ((Math.sin(seed + r * 7 + c * 13) + 1) * 0.5) * 20 - 10;
        ctx.fillStyle = `rgba(${145 + shade}, ${152 + shade}, ${164 + shade}, 0.28)`;
        ctx.fillRect(bx + 2, by + 2, colW - 4, rowH - 4);
      }
    }

    ctx.strokeStyle = 'rgba(51, 65, 85, 0.42)';
    ctx.lineWidth = 3;
    for (let r = 1; r < rows; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * rowH);
      ctx.lineTo(w, r * rowH);
      ctx.stroke();
    }
    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 0 ? 0 : colW * 0.5;
      for (let c = 0; c <= cols; c++) {
        const bx = c * colW + offset;
        ctx.beginPath();
        ctx.moveTo(bx, r * rowH);
        ctx.lineTo(bx, (r + 1) * rowH);
        ctx.stroke();
      }
    }

    // 3. Chisel cracks across wall
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 14; i++) {
      const sx = ((Math.sin(seed * 3.1 + i * 17) + 1) * 0.5) * w;
      const sy = ((Math.cos(seed * 2.3 + i * 11) + 1) * 0.5) * h;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.sin(i * 4.2) * 38, sy + Math.cos(i * 3.7) * 28);
      ctx.lineTo(sx + Math.sin(i * 7.1) * 65, sy + Math.cos(i * 5.9) * 45);
      ctx.stroke();
    }

    // 4. Variety-show yellow/black hazard base bar at bottom edge of the sliding wall
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, h - 22, w, 22);
    ctx.fillStyle = '#1e293b';
    for (let sx = -24; sx < w + 24; sx += 36) {
      ctx.beginPath();
      ctx.moveTo(sx, h);
      ctx.lineTo(sx + 16, h);
      ctx.lineTo(sx + 28, h - 22);
      ctx.lineTo(sx + 12, h - 22);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 5. Cut out hole on front wallCanvas
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    drawHoleShapes(ctx, question.shapes, w, h, 0);
    ctx.restore();

    // 6. Outer metallic studio frame around the wall
    ctx.save();
    ctx.strokeStyle = stageCfg.accentColor;
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.restore();

    // 7. Prepare 3D Extruded Depth Layer (same hole cut out so center stays 100% transparent!)
    const dCtx = this.wallDepthCtx;
    dCtx.clearRect(0, 0, w, h);
    dCtx.fillStyle = '#334155';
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
    kickPulse: number,
    accentColor: string,
    isMissFreeze = false,
  ): void {
    const drawScale = scale * kickPulse;
    const w = canvasW * drawScale;
    const h = canvasH * drawScale;
    const x = (canvasW - w) * 0.5;
    const centerY = canvasH * (0.42 + Math.min(1, scale) * 0.08);
    const y = centerY - h * 0.5;

    ctx.save();
    // Draw 3D extruded back-thickness slices (hole is cut out, so center stays 100% transparent!)
    const depth = Math.max(4, 22 * scale);
    ctx.globalAlpha = Math.min(0.92, 0.45 + scale * 0.47);
    for (let s = 3; s >= 1; s--) {
      const t = s / 3;
      ctx.drawImage(this.wallDepthCanvas, x - depth * 0.35 * t, y - depth * 0.55 * t, w, h);
    }

    ctx.shadowColor = isMissFreeze ? 'rgba(239, 68, 68, 0.95)' : 'rgba(15, 23, 42, 0.75)';
    ctx.shadowBlur = isMissFreeze ? 36 : 24;

    ctx.globalAlpha = Math.min(0.96, 0.52 + scale * 0.48);
    ctx.drawImage(this.wallCanvas, x, y, w, h);

    ctx.strokeStyle = isMissFreeze ? '#ef4444' : accentColor;
    ctx.lineWidth = Math.max(2, 6 * scale);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  public renderCollisionOverlay(
    ctx: CanvasRenderingContext2D,
    canvasW: number,
    canvasH: number,
    collisionMask: Uint8Array,
  ): void {
    const imgData = this.collisionCtx.createImageData(MASK_W, MASK_H);
    const data = imgData.data;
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

    ctx.fillStyle = '#94a3b8';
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
      }

      const pulse = 1 + 0.08 * Math.sin(nowMs * 0.012);

      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r * (1.1 + lifeRatio * 0.55), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lifeRatio);
      ctx.strokeStyle = coreColor;
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.arc(x, y, r * pulse, 0, Math.PI * 2);
      ctx.fillStyle = coreColor;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#0f172a';
      ctx.font = `900 ${Math.round(r * 0.75)}px ui-monospace, SFMono-Regular, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(icon, x, y + 1);
      ctx.restore();
    }
  }

  public spawnParticles(
    x: number,
    y: number,
    count: number,
    colors: string[],
    speed = 5,
    kind: 'debris' | 'splash' = 'debris',
  ): void {
    for (let i = 0; i < count; i++) {
      const angle =
        kind === 'splash'
          ? -Math.PI * 0.15 - Math.random() * Math.PI * 0.7
          : Math.random() * Math.PI * 2;
      const spd = (0.4 + Math.random() * 0.9) * speed;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd - (kind === 'splash' ? 4 : 1.5),
        size: kind === 'splash' ? 5 + Math.random() * 8 : 4 + Math.random() * 7,
        color: colors[i % colors.length],
        alpha: 1,
        life: 0,
        maxLife: 28 + Math.random() * 24,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.25,
        kind,
      });
    }
  }

  public updateAndDrawParticles(ctx: CanvasRenderingContext2D): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life++;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx;
      p.y += p.vy;
      p.vy += p.kind === 'splash' ? 0.32 : 0.22;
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
    stageTitle: string,
    subStageLabel: string,
  ): void {
    const cx = canvasW * 0.5;
    const cy = canvasH * 0.52;

    // Smooth ease-out zoom from far (0.28) to near (1.42)
    const eased = 1 - Math.pow(1 - Math.min(1, digitProgress), 2.2);
    const zoomScale = 0.28 + eased * 1.14;
    const alpha = digitProgress > 0.85 ? Math.max(0.15, (1 - digitProgress) / 0.15) : 1.0;

    ctx.save();
    // Large sub-stage header banner
    ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    const bannerW = Math.min(canvasW * 0.72, 560);
    const bannerH = 54;
    ctx.beginPath();
    ctx.roundRect(cx - bannerW / 2, canvasH * 0.12, bannerW, bannerH, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fde047';
    ctx.font = '900 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${stageTitle}・${subStageLabel}`, cx, canvasH * 0.12 + bannerH / 2);

    // Giant zooming 3 - 2 - 1 digit from far to near!
    ctx.translate(cx, cy);
    ctx.scale(zoomScale, zoomScale);
    ctx.globalAlpha = alpha;

    ctx.shadowColor = 'rgba(251, 191, 36, 0.95)';
    ctx.shadowBlur = 32;
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#0f172a';
    ctx.font = '900 170px ui-monospace, SFMono-Regular, monospace';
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
