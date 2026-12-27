import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

export const MASK_W = 256;
export const MASK_H = 144;

const VISION_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm';
const SELFIE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

export type SegmenterBackend = 'GPU' | 'CPU' | 'DEMO';

export class VisionSegmenter {
  private segmenter: ImageSegmenter | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private backend: SegmenterBackend = 'GPU';
  private ready = false;
  private demoMode = false;

  /** Downsampled 256x144 mirrored binary mask (0 = background, 1 = player body) */
  public readonly mask = new Uint8Array(MASK_W * MASK_H);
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
  ): Promise<{ ok: boolean; backend: SegmenterBackend; error?: string }> {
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
      onStatus?.('正在載入 MediaPipe 去背模型...');
      const vision = await FilesetResolver.forVisionTasks(VISION_WASM_URL);

      try {
        this.segmenter = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SELFIE_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
        this.backend = 'GPU';
      } catch {
        onStatus?.('GPU Delegate 不可用，自動切換至 CPU 模式...');
        this.segmenter = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SELFIE_MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
        this.backend = 'CPU';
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

    if (this.demoMode || !this.video || !this.segmenter) {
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

    const result = this.segmenter.segmentForVideo(this.video, nowMs);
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
    if (this.segmenter) {
      this.segmenter.close();
      this.segmenter = null;
    }
    this.ready = false;
  }
}

export const visionSegmenter = new VisionSegmenter();
