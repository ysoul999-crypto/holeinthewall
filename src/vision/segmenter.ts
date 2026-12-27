import { FilesetResolver, ImageSegmenter, NormalizedLandmark, PoseLandmarker } from '@mediapipe/tasks-vision';

export const MASK_W = 256;
export const MASK_H = 144;

const VISION_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm';
const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task';
const SELFIE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

export type SegmenterBackend = 'GPU' | 'CPU' | 'DEMO';

export class VisionSegmenter {
  private poseLandmarker: PoseLandmarker | null = null;
  private segmenter: ImageSegmenter | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private backend: SegmenterBackend = 'GPU';
  private ready = false;
  private demoMode = false;
  private usePoseTracking = true;

  /** Downsampled 256x144 mirrored binary mask (0 = background, 1 = P1/P2 foreground body) */
  public readonly mask = new Uint8Array(MASK_W * MASK_H);
  public activeLandmarks: NormalizedLandmark[][] = [];
  public maskVersion = 0;
  private lastVideoTime = -1;
  private lastInferenceMs = 0;

  // Demo virtual player position
  private demoPhase = 0;

  public getBackend(): SegmenterBackend {
    return this.backend;
  }

  public isReady(): boolean {
    return this.ready;
  }

  public isDemoMode(): boolean {
    return this.demoMode;
  }

  public getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  /**
   * Initializes camera (<video playsinline muted autoplay>) and MediaPipe ImageSegmenter
   * with GPU delegate and automatic CPU fallback.
   */
  public async init(
    videoEl: HTMLVideoElement,
    onStatus?: (msg: string) => void,
    usePoseTracking = true,
  ): Promise<{ ok: boolean; backend: SegmenterBackend; error?: string }> {
    this.usePoseTracking = usePoseTracking;
    this.video = videoEl;
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('muted', '');
    this.video.setAttribute('autoplay', '');
    this.video.playsInline = true;
    this.video.muted = true;

    try {
      onStatus?.('正在請求前鏡頭權限...');
      const isMobile =
        /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) ||
        Math.min(window.screen.width, window.screen.height) <= 900;
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'user' },
          width: { ideal: isMobile ? 960 : 1280 },
          height: { ideal: isMobile ? 540 : 720 },
          frameRate: { ideal: isMobile ? 24 : 30, max: 30 },
        },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.demoMode = true;
      this.backend = 'DEMO';
      this.ready = true;
      return {
        ok: false,
        backend: 'DEMO',
        error: `無法取得前鏡頭 (${msg})，已切換為模擬玩家測試模式`,
      };
    }

    try {
      onStatus?.(
        usePoseTracking
          ? '正在載入 MediaPipe 骨架追蹤模型...'
          : '正在載入 MediaPipe 輕量去背模型...',
      );
      const vision = await FilesetResolver.forVisionTasks(VISION_WASM_URL);

      const loadImageSegmenter = async () => {
        try {
          this.segmenter = await ImageSegmenter.createFromOptions(vision, {
            baseOptions: { modelAssetPath: SELFIE_MODEL_URL, delegate: 'GPU' },
            runningMode: 'VIDEO',
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          });
          this.backend = 'GPU';
        } catch {
          this.segmenter = await ImageSegmenter.createFromOptions(vision, {
            baseOptions: { modelAssetPath: SELFIE_MODEL_URL, delegate: 'CPU' },
            runningMode: 'VIDEO',
            outputCategoryMask: false,
            outputConfidenceMasks: true,
          });
          this.backend = 'CPU';
        }
      };

      if (usePoseTracking) {
        const createPose = async (delegate: 'GPU' | 'CPU') =>
          PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: POSE_MODEL_URL,
              delegate,
            },
            runningMode: 'VIDEO',
            numPoses: 4,
            minPoseDetectionConfidence: 0.55,
            minPosePresenceConfidence: 0.55,
            minTrackingConfidence: 0.55,
            outputSegmentationMasks: true,
          });

        try {
          this.poseLandmarker = await createPose('GPU');
          this.backend = 'GPU';
        } catch {
          onStatus?.('GPU Delegate 不可用，嘗試 CPU 骨架追蹤...');
          try {
            this.poseLandmarker = await createPose('CPU');
            this.backend = 'CPU';
          } catch {
            onStatus?.('切換至輕量去背模型...');
            await loadImageSegmenter();
          }
        }
      } else {
        await loadImageSegmenter();
      }

      this.demoMode = false;
      this.ready = true;
      return { ok: true, backend: this.backend };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.demoMode = true;
      this.backend = 'DEMO';
      this.ready = true;
      return {
        ok: false,
        backend: 'DEMO',
        error: `模型載入失敗 (${msg})，已切換為模擬玩家測試模式`,
      };
    }
  }

  public enableDemoMode(): void {
    this.demoMode = true;
    this.backend = 'DEMO';
    this.ready = true;
  }

  /**
   * Processes current video frame and updates `this.mask` (256x144 mirrored).
   * `minIntervalMs` throttles MediaPipe GPU/CPU inference to save mobile battery.
   */
  public updateMask(nowMs: number, isDuo = false, minIntervalMs = 36): void {
    if (!this.ready || document.hidden) return;

    if (this.demoMode || !this.video || (!this.poseLandmarker && !this.segmenter)) {
      if (nowMs - this.lastInferenceMs < minIntervalMs) return;
      this.lastInferenceMs = nowMs;
      this.renderDemoMask(nowMs, isDuo);
      this.maskVersion++;
      return;
    }

    if (this.video.readyState < 2 || this.video.currentTime === this.lastVideoTime) {
      return;
    }
    if (minIntervalMs > 0 && nowMs - this.lastInferenceMs < minIntervalMs) {
      return;
    }
    this.lastVideoTime = this.video.currentTime;
    this.lastInferenceMs = nowMs;

    if (this.usePoseTracking && this.poseLandmarker) {
      const result = this.poseLandmarker.detectForVideo(this.video, nowMs);
      const selectedIndices = this.selectForegroundPlayerIndices(result.landmarks, isDuo);
      this.activeLandmarks = selectedIndices.map((idx) => result.landmarks[idx]);
      this.mask.fill(0);
      if (result.segmentationMasks && selectedIndices.length > 0) {
        for (const pIdx of selectedIndices) {
          const m = result.segmentationMasks[pIdx];
          if (!m) continue;
          const data = m.getAsFloat32Array();
          this.mergeMirroredFloatMask(data, m.width, m.height);
        }
      }
      result.close();
      this.maskVersion++;
      return;
    }

    const result = this.segmenter!.segmentForVideo(this.video, nowMs);
    const confMask = result.confidenceMasks?.[0];
    if (confMask) {
      const srcW = confMask.width;
      const srcH = confMask.height;
      const data = confMask.getAsFloat32Array();
      this.downsampleMirroredFloatMask(data, srcW, srcH);
    } else if (result.categoryMask) {
      const srcW = result.categoryMask.width;
      const srcH = result.categoryMask.height;
      const data = result.categoryMask.getAsUint8Array();
      this.downsampleMirroredCategoryMask(data, srcW, srcH);
    }
    result.close();
    this.maskVersion++;
  }

  /**
   * Selects only the foreground P1 (and P2 in Duo) skeletons based on body span,
   * shoulder width, and lower-frame grounding, ignoring sofa sitters & background passersby.
   */
  private selectForegroundPlayerIndices(
    allLandmarks: NormalizedLandmark[][],
    isDuo: boolean,
  ): number[] {
    if (!allLandmarks || allLandmarks.length === 0) return [];

    interface ScoredPose {
      idx: number;
      centerX: number; // mirrored [0..1]
      score: number;
    }

    const candidates: ScoredPose[] = [];
    for (let i = 0; i < allLandmarks.length; i++) {
      const lm = allLandmarks[i];
      if (!lm || lm.length < 29) continue;

      let minY = 1;
      let maxY = 0;
      for (const k of [0, 11, 12, 15, 16, 23, 24, 25, 26, 27, 28]) {
        const pt = lm[k];
        if (!pt) continue;
        if ((pt.visibility ?? 1) < 0.25) continue;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
      const bodyHeight = Math.max(0, maxY - minY);
      const shoulderSpan = Math.hypot(lm[11].x - lm[12].x, lm[11].y - lm[12].y);
      const torsoHeight = Math.abs((lm[23].y + lm[24].y) * 0.5 - (lm[11].y + lm[12].y) * 0.5);

      // Filter out tiny distant background people
      if (bodyHeight < 0.22 && shoulderSpan < 0.06) continue;

      const rawCenterX = (lm[11].x + lm[12].x + lm[23].x + lm[24].x) * 0.25;
      const centerX = 1 - rawCenterX; // mirrored screen X
      const groundedBonus = maxY >= 0.65 ? 0.35 : 0;
      const score = bodyHeight * 1.6 + shoulderSpan * 2.4 + torsoHeight * 1.2 + groundedBonus;

      candidates.push({ idx: i, centerX, score });
    }

    if (candidates.length === 0) return [];
    candidates.sort((a, b) => b.score - a.score);

    if (!isDuo) {
      return [candidates[0].idx];
    }

    // Duo: pick best foreground pose in left half and best foreground pose in right half
    const leftBest = candidates.find((c) => c.centerX < 0.52);
    const rightBest = candidates.find((c) => c.centerX >= 0.48 && c.idx !== leftBest?.idx);
    const picked: number[] = [];
    if (leftBest) picked.push(leftBest.idx);
    if (rightBest) picked.push(rightBest.idx);

    // If both stood slightly on one side, still allow up to 2 foreground poses
    for (const c of candidates) {
      if (picked.length >= 2) break;
      if (!picked.includes(c.idx)) picked.push(c.idx);
    }
    return picked;
  }

  private mergeMirroredFloatMask(src: Float32Array, srcW: number, srcH: number): void {
    const scaleX = srcW / MASK_W;
    const scaleY = srcH / MASK_H;
    for (let y = 0; y < MASK_H; y++) {
      const sy = Math.min(srcH - 1, Math.floor(y * scaleY));
      const rowOffset = sy * srcW;
      const dstRow = y * MASK_W;
      for (let x = 0; x < MASK_W; x++) {
        const sx = Math.min(srcW - 1, Math.floor((MASK_W - 1 - x) * scaleX));
        if (src[rowOffset + sx] >= 0.48) {
          this.mask[dstRow + x] = 1;
        }
      }
    }
  }

  private downsampleMirroredFloatMask(src: Float32Array, srcW: number, srcH: number): void {
    const scaleX = srcW / MASK_W;
    const scaleY = srcH / MASK_H;
    for (let y = 0; y < MASK_H; y++) {
      const sy = Math.min(srcH - 1, Math.floor(y * scaleY));
      const rowOffset = sy * srcW;
      const dstRow = y * MASK_W;
      for (let x = 0; x < MASK_W; x++) {
        // Horizontal mirror: read from (MASK_W - 1 - x)
        const sx = Math.min(srcW - 1, Math.floor((MASK_W - 1 - x) * scaleX));
        // selfie_segmenter confidence: >= 0.50 is foreground person
        this.mask[dstRow + x] = src[rowOffset + sx] >= 0.5 ? 1 : 0;
      }
    }
  }

  private downsampleMirroredCategoryMask(src: Uint8Array, srcW: number, srcH: number): void {
    const scaleX = srcW / MASK_W;
    const scaleY = srcH / MASK_H;
    for (let y = 0; y < MASK_H; y++) {
      const sy = Math.min(srcH - 1, Math.floor(y * scaleY));
      const rowOffset = sy * srcW;
      const dstRow = y * MASK_W;
      for (let x = 0; x < MASK_W; x++) {
        const sx = Math.min(srcW - 1, Math.floor((MASK_W - 1 - x) * scaleX));
        this.mask[dstRow + x] = src[rowOffset + sx] > 0 ? 1 : 0;
      }
    }
  }

  private renderDemoMask(nowMs: number, isDuo: boolean): void {
    this.demoPhase = nowMs * 0.002;
    this.mask.fill(0);
    const drawPerson = (cxNorm: number, armRaise: number) => {
      const cx = cxNorm * MASK_W;
      const headY = 0.25 * MASK_H;
      // Head
      this.fillCircle(cx, headY, 11);
      // Torso
      this.fillRect(cx - 12, 0.34 * MASK_H, 24, 42);
      // Arms raised clearly to touch the high Start Buttons (ny ~ 0.21)
      const handY = (0.28 - armRaise * 0.11) * MASK_H;
      if (isDuo) {
        this.fillRect(cx - 34, handY, 22, 12);
        this.fillRect(cx + 12, handY, 22, 12);
      } else {
        this.fillRect(cx - 56, handY, 44, 14);
        this.fillRect(cx + 12, handY, 44, 14);
      }
      // Legs (clearly inside bottom clearance)
      this.fillRect(cx - 11, 0.63 * MASK_H, 9, 36);
      this.fillRect(cx + 2, 0.63 * MASK_H, 9, 36);
    };

    const sway = Math.sin(this.demoPhase) * 0.015;
    const raise = 0.8 + 0.2 * Math.sin(this.demoPhase * 0.7);
    if (isDuo) {
      drawPerson(0.26 + sway, raise);
      drawPerson(0.74 - sway, raise);
    } else {
      drawPerson(0.5 + sway, raise);
    }
  }

  private fillCircle(cx: number, cy: number, r: number): void {
    const r2 = r * r;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(MASK_W - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(MASK_H - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy <= r2) {
          this.mask[y * MASK_W + x] = 1;
        }
      }
    }
  }

  private fillRect(x: number, y: number, w: number, h: number): void {
    const x0 = Math.max(0, Math.floor(x));
    const x1 = Math.min(MASK_W - 1, Math.ceil(x + w));
    const y0 = Math.max(0, Math.floor(y));
    const y1 = Math.min(MASK_H - 1, Math.ceil(y + h));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        this.mask[py * MASK_W + px] = 1;
      }
    }
  }

  public dispose(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.usePoseTracking && this.poseLandmarker) {
      this.poseLandmarker.close();
      this.poseLandmarker = null;
    }
    if (this.segmenter) {
      this.segmenter.close();
      this.segmenter = null;
    }
    this.ready = false;
  }
}

export const visionSegmenter = new VisionSegmenter();
