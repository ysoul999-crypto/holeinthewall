/**
 * Extensible JSON/SVG-compatible hole geometry format.
 * All coordinates are normalized in [0..1] relative to the 16:9 wall frame (x: 0..1, y: 0..1).
 * For Duo split/versus modes, single-player poses can be placed at x-center 0.27 (P1) and 0.73 (P2)
 * with scaleX=0.52, while coopPoses use the full 0..1 width.
 */

export type HoleShape =
  | {
      type: 'circle';
      cx: number;
      cy: number;
      r: number; // relative to height (16:9 aspect handled in renderer)
    }
  | {
      type: 'ellipse';
      cx: number;
      cy: number;
      rx: number; // relative to width
      ry: number; // relative to height
      rot?: number; // radians
    }
  | {
      type: 'capsule';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      r: number; // half-thickness relative to height
    }
  | {
      type: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      rx?: number;
      rot?: number;
    }
  | {
      type: 'polygon';
      points: Array<[number, number]>;
    }
  | {
      /** Extensible SVG path in normalized 0..1000 x 0..562.5 viewBox */
      type: 'svgPath';
      d: string;
    };

export interface PoseDef {
  id: string;
  name: string;
  funnyTag: string;
  stage: number; // 1..8
  chiselSeed: number;
  /** Extra jaggedness factor (1.0 = normal, 2.2 = Stage 1 rough rock hole) */
  roughness?: number;
  /** Whether to allow random horizontal mirror in Stage 6+ or sabotage */
  allowMirror?: boolean;
  shapes: HoleShape[];
}

export interface CoopPoseDef {
  id: string;
  name: string;
  funnyTag: string;
  minStage: number;
  chiselSeed: number;
  roughness?: number;
  shapes: HoleShape[];
}

export interface StageQuestion {
  id: string;
  name: string;
  funnyTag: string;
  chiselSeed: number;
  roughness: number;
  mirrored: boolean;
  shapes: HoleShape[];
  /** For Duo Versus: independent P1 and P2 shapes (left and right halves) */
  p1Shapes?: HoleShape[];
  p2Shapes?: HoleShape[];
}
