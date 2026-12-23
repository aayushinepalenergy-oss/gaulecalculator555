/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GAULE DOCUMENT SCANNER — 100% OFFLINE FULL-HD COMPUTER VISION & PDF ENGINE
 *
 * Pure client-side processing (no paid API, no cloud server, no network):
 * - Sobel + Paper-Luminance Auto Document Edge Detection
 * - 8-DOF Homography Perspective Correction with Bilinear Interpolation
 * - Full-Resolution 90° Rotation & Manual/Perspective Crop
 * - Filters: Original, Color Boost, Grayscale, Adaptive B&W Scan (Bradley-Roth)
 * - Multi-page PDF generation via bundled jsPDF with explicit quality options
 */

import { jsPDF } from 'jspdf';

export interface NormalizedPoint {
  x: number; // 0..1
  y: number; // 0..1
}

export interface DocumentQuad {
  tl: NormalizedPoint;
  tr: NormalizedPoint;
  br: NormalizedPoint;
  bl: NormalizedPoint;
}

export type DocumentFilterMode = 'original' | 'color' | 'grayscale' | 'bw' | 'enhance';
export type PdfQualityPreset = 'original' | 'high' | 'balanced' | 'compact';

export interface DocumentFilterOptions {
  brightness?: number; // -50 .. +50
  contrast?: number; // -50 .. +50
  autoEnhanceLowLight?: boolean;
}

export function createDefaultQuad(margin = 0.06): DocumentQuad {
  return {
    tl: { x: margin, y: margin },
    tr: { x: 1 - margin, y: margin },
    br: { x: 1 - margin, y: 1 - margin },
    bl: { x: margin, y: 1 - margin },
  };
}

export function createFullFrameQuad(): DocumentQuad {
  return createDefaultQuad(0);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function quadArea(q: DocumentQuad): number {
  const pts = [q.tl, q.tr, q.br, q.bl];
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function isConvexQuad(q: DocumentQuad): boolean {
  const pts = [q.tl, q.tr, q.br, q.bl];
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % 4];
    const p2 = pts[(i + 2) % 4];
    const cross = (p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x);
    if (Math.abs(cross) < 1e-6) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (sign !== s) return false;
  }
  return true;
}

export type DetectedDocumentShape = 'a4' | 'id_card' | 'receipt' | 'document' | 'none';

export interface FrameAnalysisResult {
  detected: boolean;
  confidence: number;
  quad: DocumentQuad;
  shape: DetectedDocumentShape;
  meanLuminance: number;
  blurScore: number;
  isLowLight: boolean;
  isBlurry: boolean;
}

function pointAngleCos(
  a: NormalizedPoint,
  b: NormalizedPoint,
  c: NormalizedPoint
): number {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const mag = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (mag < 1e-6) return 1;
  return (v1x * v2x + v1y * v2y) / mag;
}

function hasValidCornerAngles(q: DocumentQuad): boolean {
  const pts = [q.tl, q.tr, q.br, q.bl];
  for (let i = 0; i < 4; i++) {
    const prev = pts[(i + 3) % 4];
    const curr = pts[i];
    const next = pts[(i + 1) % 4];
    // cos(32 deg) ~ 0.848 -> reject ultra-sharp collapsed spikes (<32 deg or >148 deg)
    if (Math.abs(pointAngleCos(prev, curr, next)) > 0.85) {
      return false;
    }
  }
  return true;
}

function orderCornersClockwise(pts: NormalizedPoint[]): DocumentQuad {
  if (pts.length !== 4) return createDefaultQuad(0.06);
  // Centroid-angle sort guarantees consistent clockwise ordering
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25;
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );
  // Rotate sorted cycle so the vertex closest to top-left (min x + y) is TL
  let tlIdx = 0;
  let bestSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < bestSum) {
      bestSum = s;
      tlIdx = i;
    }
  }
  const ordered = [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
  return {
    tl: { x: clamp01(ordered[0].x), y: clamp01(ordered[0].y) },
    tr: { x: clamp01(ordered[1].x), y: clamp01(ordered[1].y) },
    br: { x: clamp01(ordered[2].x), y: clamp01(ordered[2].y) },
    bl: { x: clamp01(ordered[3].x), y: clamp01(ordered[3].y) },
  };
}

function convexHullPoints(points: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  if (points.length <= 3) return points;
  const sorted = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Array<{ x: number; y: number }> = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Array<{ x: number; y: number }> = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function reduceHullTo4Corners(
  hull: Array<{ x: number; y: number }>,
  width: number,
  height: number
): DocumentQuad | null {
  if (hull.length < 4) return null;

  // Iteratively prune the vertex contributing the smallest triangle area until <= 14 vertices remain
  const pts = [...hull];
  while (pts.length > 14) {
    let minArea = Infinity;
    let minIdx = 0;
    const m = pts.length;
    for (let i = 0; i < m; i++) {
      const a = pts[(i + m - 1) % m];
      const b = pts[i];
      const c = pts[(i + 1) % m];
      const triArea = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
      if (triArea < minArea) {
        minArea = triArea;
        minIdx = i;
      }
    }
    pts.splice(minIdx, 1);
  }

  // Exact search for the maximum-area quadrilateral among reduced convex hull vertices
  const m = pts.length;
  let bestQuad: [number, number, number, number] | null = null;
  let bestArea = 0;
  for (let i = 0; i < m - 3; i++) {
    for (let j = i + 1; j < m - 2; j++) {
      for (let k = j + 1; k < m - 1; k++) {
        for (let l = k + 1; l < m; l++) {
          const p0 = pts[i];
          const p1 = pts[j];
          const p2 = pts[k];
          const p3 = pts[l];
          const area =
            Math.abs(
              p0.x * p1.y -
                p1.x * p0.y +
                (p1.x * p2.y - p2.x * p1.y) +
                (p2.x * p3.y - p3.x * p2.y) +
                (p3.x * p0.y - p0.x * p3.y)
            ) * 0.5;
          if (area > bestArea) {
            bestArea = area;
            bestQuad = [i, j, k, l];
          }
        }
      }
    }
  }

  if (!bestQuad) return null;
  const normPts = bestQuad.map((idx) => ({
    x: pts[idx].x / width,
    y: pts[idx].y / height,
  }));
  return orderCornersClockwise(normPts);
}

export function classifyDocumentShape(
  srcWidth: number,
  srcHeight: number,
  quad: DocumentQuad
): DetectedDocumentShape {
  const { outWidth, outHeight } = computeOutputDimensionsForQuad(srcWidth, srcHeight, quad);
  const shortSide = Math.max(1, Math.min(outWidth, outHeight));
  const longSide = Math.max(outWidth, outHeight);
  const ratio = longSide / shortSide;

  if (ratio >= 1.24 && ratio <= 1.49) return 'a4';
  if (ratio > 1.49 && ratio <= 1.85) return 'id_card';
  if (ratio > 1.85) return 'receipt';
  return 'document';
}

export function smoothDocumentQuad(
  prev: DocumentQuad | null,
  next: DocumentQuad,
  alpha = 0.35
): DocumentQuad {
  if (!prev) return next;
  const mix = (a: number, b: number) => a + (b - a) * alpha;
  return {
    tl: { x: mix(prev.tl.x, next.tl.x), y: mix(prev.tl.y, next.tl.y) },
    tr: { x: mix(prev.tr.x, next.tr.x), y: mix(prev.tr.y, next.tr.y) },
    br: { x: mix(prev.br.x, next.br.x), y: mix(prev.br.y, next.br.y) },
    bl: { x: mix(prev.bl.x, next.bl.x), y: mix(prev.bl.y, next.bl.y) },
  };
}

/**
 * Real-time RGBA computer vision engine (runs <20ms on <=240px frames):
 * - Computes illumination (Low-Light warning) and Laplacian sharpness variance (Blur warning)
 * - Combines outer-ring color/luminance segmentation + connected component contour +
 *   Convex Hull 4-corner fitting + Sobel edge perimeter verification
 * - Classifies document aspect ratio (A4 Page, ID Card / Citizenship, Receipt / Bill)
 */
export function analyzeDocumentFrameRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): FrameAnalysisResult {
  const fallbackQuad = createDefaultQuad(0.06);
  if (width < 24 || height < 24 || rgba.length < width * height * 4) {
    return {
      detected: false,
      confidence: 0,
      quad: fallbackQuad,
      shape: 'none',
      meanLuminance: 128,
      blurScore: 100,
      isLowLight: false,
      isBlurry: false,
    };
  }

  const total = width * height;
  const lum = new Float32Array(total);
  let lumSum = 0;
  let minLum = 255;
  let maxLum = 0;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const l = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
    lum[i] = l;
    lumSum += l;
    if (l < minLum) minLum = l;
    if (l > maxLum) maxLum = l;
  }
  const meanLuminance = lumSum / total;
  const isLowLight = meanLuminance < 48;

  // Blur detection via discrete Laplacian variance over central ROI
  const roiX0 = Math.floor(width * 0.12);
  const roiX1 = Math.ceil(width * 0.88);
  const roiY0 = Math.floor(height * 0.12);
  const roiY1 = Math.ceil(height * 0.88);
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = Math.max(1, roiY0); y < Math.min(height - 1, roiY1); y++) {
    for (let x = Math.max(1, roiX0); x < Math.min(width - 1, roiX1); x++) {
      const idx = y * width + x;
      const lap =
        4 * lum[idx] - lum[idx - 1] - lum[idx + 1] - lum[idx - width] - lum[idx + width];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;
    }
  }
  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const blurScore = lapCount > 0 ? lapSqSum / lapCount - lapMean * lapMean : 0;
  const dynamicRange = maxLum - minLum;
  // Flag blur when scene has noticeable contrast (doc/object present) yet lacks sharp high-frequency edges
  const isBlurry = !isLowLight && dynamicRange > 38 && blurScore < 42;

  // 3x3 Gaussian smoothing
  const smooth = new Float32Array(total);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      smooth[idx] =
        (lum[idx - width - 1] +
          2 * lum[idx - width] +
          lum[idx - width + 1] +
          2 * lum[idx - 1] +
          4 * lum[idx] +
          2 * lum[idx + 1] +
          lum[idx + width - 1] +
          2 * lum[idx + width] +
          lum[idx + width + 1]) /
        16;
    }
  }

  // Sobel gradient magnitude
  const grad = new Float32Array(total);
  let sumGrad = 0;
  let maxGrad = 0;
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const idx = y * width + x;
      const gx =
        -smooth[idx - width - 1] +
        smooth[idx - width + 1] -
        2 * smooth[idx - 1] +
        2 * smooth[idx + 1] -
        smooth[idx + width - 1] +
        smooth[idx + width + 1];
      const gy =
        -smooth[idx - width - 1] -
        2 * smooth[idx - width] -
        smooth[idx - width + 1] +
        smooth[idx + width - 1] +
        2 * smooth[idx + width] +
        smooth[idx + width + 1];
      const g = Math.hypot(gx, gy);
      grad[idx] = g;
      sumGrad += g;
      if (g > maxGrad) maxGrad = g;
    }
  }
  const meanGrad = sumGrad / Math.max(1, total);

  // Sample outer frame border to estimate background color/luminance
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgCount = 0;
  const borderW = Math.max(2, Math.floor(Math.min(width, height) * 0.04));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < borderW || x >= width - borderW || y < borderW || y >= height - borderW) {
        const o = (y * width + x) * 4;
        bgR += rgba[o];
        bgG += rgba[o + 1];
        bgB += rgba[o + 2];
        bgCount++;
      }
    }
  }
  if (bgCount > 0) {
    bgR /= bgCount;
    bgG /= bgCount;
    bgB /= bgCount;
  }
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;

  // Candidate 1: Foreground-vs-background region segmentation -> largest component -> Convex Hull -> 4-corner quad
  const contrastMap = new Float32Array(total);
  let maxContrast = 0;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const dr = rgba[o] - bgR;
    const dg = rgba[o + 1] - bgG;
    const db = rgba[o + 2] - bgB;
    const colorDiff = Math.sqrt(dr * dr + dg * dg + db * db);
    const lumDiff = Math.abs(lum[i] - bgLum);
    const score = lumDiff * 0.65 + colorDiff * 0.55;
    contrastMap[i] = score;
    if (score > maxContrast) maxContrast = score;
  }

  let segQuad: DocumentQuad | null = null;
  if (maxContrast > 28) {
    const fgThresh = Math.max(24, maxContrast * 0.36);
    const mask = new Uint8Array(total);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * width + x;
        if (contrastMap[idx] >= fgThresh) {
          mask[idx] = 1;
        }
      }
    }

    // BFS largest connected foreground component
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let bestComp: number[] = [];

    for (let y = 2; y < height - 2; y += 2) {
      for (let x = 2; x < width - 2; x += 2) {
        const start = y * width + x;
        if (mask[start] !== 1 || visited[start]) continue;

        let head = 0;
        let tail = 0;
        queue[tail++] = start;
        visited[start] = 1;
        const comp: number[] = [];

        while (head < tail) {
          const cur = queue[head++];
          comp.push(cur);
          const cy = Math.floor(cur / width);
          const cx = cur - cy * width;
          if (cx > 1 && mask[cur - 1] && !visited[cur - 1]) {
            visited[cur - 1] = 1;
            queue[tail++] = cur - 1;
          }
          if (cx < width - 2 && mask[cur + 1] && !visited[cur + 1]) {
            visited[cur + 1] = 1;
            queue[tail++] = cur + 1;
          }
          if (cy > 1 && mask[cur - width] && !visited[cur - width]) {
            visited[cur - width] = 1;
            queue[tail++] = cur - width;
          }
          if (cy < height - 2 && mask[cur + width] && !visited[cur + width]) {
            visited[cur + width] = 1;
            queue[tail++] = cur + width;
          }
        }

        if (comp.length > bestComp.length) {
          bestComp = comp;
        }
      }
    }

    const compRatio = bestComp.length / total;
    if (compRatio >= 0.08 && compRatio <= 0.91) {
      const boundaryPts: Array<{ x: number; y: number }> = [];
      for (let i = 0; i < bestComp.length; i++) {
        const idx = bestComp[i];
        if (
          !mask[idx - 1] ||
          !mask[idx + 1] ||
          !mask[idx - width] ||
          !mask[idx + width]
        ) {
          const by = Math.floor(idx / width);
          const bx = idx - by * width;
          boundaryPts.push({ x: bx, y: by });
        }
      }
      if (boundaryPts.length >= 16) {
        const hull = convexHullPoints(boundaryPts);
        segQuad = reduceHullTo4Corners(hull, width, height);
      }
    }
  }

  // Candidate 2: Sobel Gradient Extreme Corners (great when bg is close to document or low contrast border)
  const edgeThreshold = Math.max(26, Math.min(maxGrad * 0.4, meanGrad * 2.35));
  let bestTlScore = Infinity;
  let bestTrScore = -Infinity;
  let bestBrScore = -Infinity;
  let bestBlScore = Infinity;

  let tl = { x: Math.round(width * 0.06), y: Math.round(height * 0.06) };
  let tr = { x: Math.round(width * 0.94), y: Math.round(height * 0.06) };
  let br = { x: Math.round(width * 0.94), y: Math.round(height * 0.94) };
  let bl = { x: Math.round(width * 0.06), y: Math.round(height * 0.94) };

  let strongEdgeCount = 0;
  const padX = Math.max(2, Math.floor(width * 0.02));
  const padY = Math.max(2, Math.floor(height * 0.02));
  const halfW = width * 0.5;
  const halfH = height * 0.5;

  for (let y = padY; y < height - padY; y++) {
    for (let x = padX; x < width - padX; x++) {
      const g = grad[y * width + x];
      if (g < edgeThreshold) continue;
      strongEdgeCount++;

      if (x <= halfW * 1.1 && y <= halfH * 1.1) {
        const s = x + y - g * 0.06;
        if (s < bestTlScore) {
          bestTlScore = s;
          tl = { x, y };
        }
      }
      if (x >= halfW * 0.9 && y <= halfH * 1.1) {
        const s = x - y + g * 0.06;
        if (s > bestTrScore) {
          bestTrScore = s;
          tr = { x, y };
        }
      }
      if (x >= halfW * 0.9 && y >= halfH * 0.9) {
        const s = x + y + g * 0.06;
        if (s > bestBrScore) {
          bestBrScore = s;
          br = { x, y };
        }
      }
      if (x <= halfW * 1.1 && y >= halfH * 0.9) {
        const s = x - y - g * 0.06;
        if (s < bestBlScore) {
          bestBlScore = s;
          bl = { x, y };
        }
      }
    }
  }

  const edgeQuad: DocumentQuad | null =
    strongEdgeCount >= Math.max(20, (width + height) * 0.25)
      ? {
          tl: { x: clamp01(tl.x / width), y: clamp01(tl.y / height) },
          tr: { x: clamp01(tr.x / width), y: clamp01(tr.y / height) },
          br: { x: clamp01(br.x / width), y: clamp01(br.y / height) },
          bl: { x: clamp01(bl.x / width), y: clamp01(bl.y / height) },
        }
      : null;

  // Score candidate quads by how strongly their 4 perimeter edges align with Sobel gradients
  const scoreQuad = (q: DocumentQuad | null): number => {
    if (!q) return 0;
    const area = quadArea(q);
    if (area < 0.08 || area > 0.93 || !isConvexQuad(q) || !hasValidCornerAngles(q)) {
      return 0;
    }
    const corners = [q.tl, q.tr, q.br, q.bl];
    let edgeHits = 0;
    const samplesPerSide = 14;
    const sampleThresh = Math.max(18, edgeThreshold * 0.55);

    for (let s = 0; s < 4; s++) {
      const a = corners[s];
      const b = corners[(s + 1) % 4];
      for (let t = 1; t < samplesPerSide; t++) {
        const f = t / samplesPerSide;
        const px = Math.round((a.x + (b.x - a.x) * f) * (width - 1));
        const py = Math.round((a.y + (b.y - a.y) * f) * (height - 1));
        // Search tiny +/-2px neighborhood for strong edge alignment
        let localMax = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const yy = py + dy;
          if (yy < 1 || yy >= height - 1) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const xx = px + dx;
            if (xx < 1 || xx >= width - 1) continue;
            const g = grad[yy * width + xx];
            if (g > localMax) localMax = g;
          }
        }
        if (localMax >= sampleThresh) edgeHits++;
      }
    }
    const edgeSupport = edgeHits / (4 * (samplesPerSide - 1));
    return edgeSupport;
  };

  const segScore = scoreQuad(segQuad);
  const edgeScore = scoreQuad(edgeQuad);

  let chosenQuad = fallbackQuad;
  let bestScore = 0;

  if (segQuad && segScore >= edgeScore && segScore > 0) {
    chosenQuad = segQuad;
    bestScore = Math.min(1, segScore + 0.15);
  } else if (edgeQuad && edgeScore > 0) {
    chosenQuad = edgeQuad;
    bestScore = edgeScore;
  }

  const detected = bestScore >= 0.42;
  const finalQuad = detected ? chosenQuad : fallbackQuad;
  const shape = detected ? classifyDocumentShape(width, height, finalQuad) : 'none';

  return {
    detected,
    confidence: bestScore,
    quad: finalQuad,
    shape,
    meanLuminance,
    blurScore,
    isLowLight,
    isBlurry,
  };
}

/**
 * Pure RGBA buffer auto-edge detector.
 * Runs on a downscaled working buffer (recommended <= 320px wide) for <25ms execution.
 */
export function detectDocumentQuadFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): DocumentQuad {
  return analyzeDocumentFrameRgba(rgba, width, height).quad;
}

/**
 * Solves 8x8 linear system Ax = b via Gaussian elimination with partial pivoting.
 */
function solveLinear8(A: number[][], b: number[]): number[] | null {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let c = col; c <= n; c++) {
      M[col][c] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let c = col; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes 3x3 Homography matrix mapping (x, y) -> (u, v) from 4 point pairs.
 * Returns flat 9-element array [h0..h7, 1].
 */
export function computeHomography(
  from: Array<{ x: number; y: number }>,
  to: Array<{ x: number; y: number }>
): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const x = from[i].x;
    const y = from[i].y;
    const u = to[i].x;
    const v = to[i].y;

    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);

    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const sol = solveLinear8(A, b);
  if (!sol) return null;
  return [...sol, 1];
}

export function computeOutputDimensionsForQuad(
  srcWidth: number,
  srcHeight: number,
  quad: DocumentQuad
): { outWidth: number; outHeight: number } {
  const tl = { x: quad.tl.x * srcWidth, y: quad.tl.y * srcHeight };
  const tr = { x: quad.tr.x * srcWidth, y: quad.tr.y * srcHeight };
  const br = { x: quad.br.x * srcWidth, y: quad.br.y * srcHeight };
  const bl = { x: quad.bl.x * srcWidth, y: quad.bl.y * srcHeight };

  const topWidth = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottomWidth = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftHeight = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightHeight = Math.hypot(br.x - tr.x, br.y - tr.y);

  const outWidth = Math.max(64, Math.round(Math.max(topWidth, bottomWidth)));
  const outHeight = Math.max(64, Math.round(Math.max(leftHeight, rightHeight)));
  return { outWidth, outHeight };
}

/**
 * Warps source RGBA buffer into rectified rectangular document at FULL native resolution
 * using inverse homography + bilinear interpolation.
 */
export function warpPerspectiveRgba(
  srcRgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  quad: DocumentQuad
): { data: Uint8ClampedArray; width: number; height: number } {
  const isFullRect =
    quad.tl.x <= 0.002 &&
    quad.tl.y <= 0.002 &&
    quad.tr.x >= 0.998 &&
    quad.tr.y <= 0.002 &&
    quad.br.x >= 0.998 &&
    quad.br.y >= 0.998 &&
    quad.bl.x <= 0.002 &&
    quad.bl.y >= 0.998;

  if (isFullRect) {
    return {
      data: new Uint8ClampedArray(srcRgba),
      width: srcWidth,
      height: srcHeight,
    };
  }

  const { outWidth, outHeight } = computeOutputDimensionsForQuad(srcWidth, srcHeight, quad);
  const dstPts = [
    { x: 0, y: 0 },
    { x: outWidth - 1, y: 0 },
    { x: outWidth - 1, y: outHeight - 1 },
    { x: 0, y: outHeight - 1 },
  ];
  const srcPts = [
    { x: quad.tl.x * (srcWidth - 1), y: quad.tl.y * (srcHeight - 1) },
    { x: quad.tr.x * (srcWidth - 1), y: quad.tr.y * (srcHeight - 1) },
    { x: quad.br.x * (srcWidth - 1), y: quad.br.y * (srcHeight - 1) },
    { x: quad.bl.x * (srcWidth - 1), y: quad.bl.y * (srcHeight - 1) },
  ];

  const H = computeHomography(dstPts, srcPts);
  if (!H) {
    return {
      data: new Uint8ClampedArray(srcRgba),
      width: srcWidth,
      height: srcHeight,
    };
  }

  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const maxSx = srcWidth - 1;
  const maxSy = srcHeight - 1;

  for (let dy = 0; dy < outHeight; dy++) {
    const rowH1 = h1 * dy + h2;
    const rowH4 = h4 * dy + h5;
    const rowH7 = h7 * dy + h8;
    const dstRowOffset = dy * outWidth * 4;

    for (let dx = 0; dx < outWidth; dx++) {
      const denom = h6 * dx + rowH7;
      if (Math.abs(denom) < 1e-8) continue;
      const sx = (h0 * dx + rowH1) / denom;
      const sy = (h3 * dx + rowH4) / denom;

      if (sx < 0 || sy < 0 || sx > maxSx || sy > maxSy) continue;

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = x0 < maxSx ? x0 + 1 : x0;
      const y1 = y0 < maxSy ? y0 + 1 : y0;
      const fx = sx - x0;
      const fy = sy - y0;
      const invFx = 1 - fx;
      const invFy = 1 - fy;

      const i00 = (y0 * srcWidth + x0) * 4;
      const i10 = (y0 * srcWidth + x1) * 4;
      const i01 = (y1 * srcWidth + x0) * 4;
      const i11 = (y1 * srcWidth + x1) * 4;

      const w00 = invFx * invFy;
      const w10 = fx * invFy;
      const w01 = invFx * fy;
      const w11 = fx * fy;

      const o = dstRowOffset + dx * 4;
      out[o] = srcRgba[i00] * w00 + srcRgba[i10] * w10 + srcRgba[i01] * w01 + srcRgba[i11] * w11;
      out[o + 1] =
        srcRgba[i00 + 1] * w00 +
        srcRgba[i10 + 1] * w10 +
        srcRgba[i01 + 1] * w01 +
        srcRgba[i11 + 1] * w11;
      out[o + 2] =
        srcRgba[i00 + 2] * w00 +
        srcRgba[i10 + 2] * w10 +
        srcRgba[i01 + 2] * w01 +
        srcRgba[i11 + 2] * w11;
      out[o + 3] = 255;
    }
  }

  return { data: out, width: outWidth, height: outHeight };
}

/**
 * Removes uneven lighting shadows and reduces background paper noise in O(W*H) using an
 * integral-image local illumination reference + edge-preserving smoothing on flat paper.
 */
export function removeDocumentShadowAndNoiseRgba(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const total = width * height;
  const out = new Uint8ClampedArray(srcRgba.length);
  const lum = new Float32Array(total);
  const integral = new Float64Array(total);
  let meanLum = 0;

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const o = idx * 4;
      const l = 0.299 * srcRgba[o] + 0.587 * srcRgba[o + 1] + 0.114 * srcRgba[o + 2];
      lum[idx] = l;
      meanLum += l;
      rowSum += l;
      integral[idx] = y === 0 ? rowSum : integral[idx - width] + rowSum;
    }
  }
  meanLum /= Math.max(1, total);

  // Low-light gamma lift when capture is dark
  const gamma = meanLum < 95 ? 0.72 : 0.92;
  const radius = Math.max(10, Math.floor(Math.min(width, height) / 14));

  for (let y = 0; y < height; y++) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(width - 1, x + radius);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);

      const a = y1 > 0 && x1 > 0 ? integral[(y1 - 1) * width + (x1 - 1)] : 0;
      const b = y1 > 0 ? integral[(y1 - 1) * width + x2] : 0;
      const c = x1 > 0 ? integral[y2 * width + (x1 - 1)] : 0;
      const d = integral[y2 * width + x2];
      const localAvg = (d - b - c + a) / Math.max(1, count);

      const idx = y * width + x;
      const o = idx * 4;
      const localLum = lum[idx];
      // Normalize against local paper brightness so cast shadows flatten smoothly to white
      const ratio = localLum / Math.max(28, localAvg * 1.06);
      const normFactor = Math.min(1.65, Math.max(0.55, ratio * 1.12));

      // Gentle noise suppression on low-gradient pixels (paper background)
      const isFlatBg =
        x > 0 &&
        x < width - 1 &&
        y > 0 &&
        y < height - 1 &&
        Math.abs(lum[idx] - lum[idx - 1]) < 9 &&
        Math.abs(lum[idx] - lum[idx + 1]) < 9 &&
        Math.abs(lum[idx] - lum[idx - width]) < 9 &&
        Math.abs(lum[idx] - lum[idx + width]) < 9;

      for (let ch = 0; ch < 3; ch++) {
        let base = srcRgba[o + ch];
        if (isFlatBg) {
          base =
            (srcRgba[o + ch] * 2 +
              srcRgba[(idx - 1) * 4 + ch] +
              srcRgba[(idx + 1) * 4 + ch] +
              srcRgba[(idx - width) * 4 + ch] +
              srcRgba[(idx + width) * 4 + ch]) /
            6;
        }
        const lifted = 255 * Math.pow(Math.min(1, Math.max(0, (base * normFactor) / 255)), gamma);
        const stretched = (lifted - 128) * 1.24 + 138;
        out[o + ch] = Math.min(255, Math.max(0, stretched));
      }
      out[o + 3] = 255;
    }
  }

  return out;
}

/**
 * Applies Original, Color+, HD Enhance (shadow & noise clean), Grayscale, or Bradley-Roth B&W filter,
 * followed by optional brightness (-50..+50) and contrast (-50..+50) tuning.
 */
export function applyDocumentFilterToRgba(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  filter: DocumentFilterMode,
  options?: DocumentFilterOptions
): Uint8ClampedArray {
  const brightness = Math.max(-50, Math.min(50, options?.brightness ?? 0));
  const contrast = Math.max(-50, Math.min(50, options?.contrast ?? 0));
  const needsBc = brightness !== 0 || contrast !== 0;

  let working: Uint8ClampedArray;
  const total = width * height;

  if (filter === 'original') {
    working = new Uint8ClampedArray(srcRgba);
  } else if (filter === 'enhance') {
    working = removeDocumentShadowAndNoiseRgba(srcRgba, width, height);
  } else if (filter === 'color') {
    // Crisp paper whitening, shadow lift & ink contrast enhancement preserving color
    const out = new Uint8ClampedArray(srcRgba.length);
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      const r = srcRgba[o];
      const g = srcRgba[o + 1];
      const b = srcRgba[o + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const gain = lum > 175 ? 1.12 : lum < 95 ? 0.88 : 1.04;
      out[o] = Math.min(255, Math.max(0, (r - 128) * 1.18 + 132) * gain);
      out[o + 1] = Math.min(255, Math.max(0, (g - 128) * 1.18 + 132) * gain);
      out[o + 2] = Math.min(255, Math.max(0, (b - 128) * 1.18 + 132) * gain);
      out[o + 3] = 255;
    }
    working = out;
  } else if (filter === 'grayscale') {
    const out = new Uint8ClampedArray(srcRgba.length);
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      const lum = 0.299 * srcRgba[o] + 0.587 * srcRgba[o + 1] + 0.114 * srcRgba[o + 2];
      const boosted = Math.min(255, Math.max(0, (lum - 128) * 1.24 + 136));
      out[o] = boosted;
      out[o + 1] = boosted;
      out[o + 2] = boosted;
      out[o + 3] = 255;
    }
    working = out;
  } else {
    // Adaptive Bradley-Roth B&W Scan (O(W*H) integral image)
    const out = new Uint8ClampedArray(srcRgba.length);
    const integral = new Float64Array(total);
    const gray = new Uint8Array(total);
    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const o = idx * 4;
        const g = Math.round(0.299 * srcRgba[o] + 0.587 * srcRgba[o + 1] + 0.114 * srcRgba[o + 2]);
        gray[idx] = g;
        rowSum += g;
        integral[idx] = y === 0 ? rowSum : integral[idx - width] + rowSum;
      }
    }

    const s = Math.max(12, Math.floor(Math.min(width, height) / 14));
    const halfS = Math.floor(s / 2);
    const t = 0.12; // 12% darker than local neighborhood -> ink

    for (let y = 0; y < height; y++) {
      const y1 = Math.max(0, y - halfS);
      const y2 = Math.min(height - 1, y + halfS);
      for (let x = 0; x < width; x++) {
        const x1 = Math.max(0, x - halfS);
        const x2 = Math.min(width - 1, x + halfS);
        const count = (x2 - x1 + 1) * (y2 - y1 + 1);

        const a = y1 > 0 && x1 > 0 ? integral[(y1 - 1) * width + (x1 - 1)] : 0;
        const b = y1 > 0 ? integral[(y1 - 1) * width + x2] : 0;
        const c = x1 > 0 ? integral[y2 * width + (x1 - 1)] : 0;
        const d = integral[y2 * width + x2];
        const localSum = d - b - c + a;

        const idx = y * width + x;
        const val = gray[idx] * count < localSum * (1 - t) ? 0 : 255;
        const o = idx * 4;
        out[o] = val;
        out[o + 1] = val;
        out[o + 2] = val;
        out[o + 3] = 255;
      }
    }
    working = out;
  }

  if (needsBc) {
    const contrastFactor = contrast >= 0 ? 1 + (contrast / 50) * 0.8 : 1 + (contrast / 50) * 0.5;
    const brightOffset = brightness * 1.4;
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      working[o] = Math.min(255, Math.max(0, (working[o] - 128) * contrastFactor + 128 + brightOffset));
      working[o + 1] = Math.min(
        255,
        Math.max(0, (working[o + 1] - 128) * contrastFactor + 128 + brightOffset)
      );
      working[o + 2] = Math.min(
        255,
        Math.max(0, (working[o + 2] - 128) * contrastFactor + 128 + brightOffset)
      );
    }
  }

  return working;
}

export function rotateRgba90(
  srcRgba: Uint8ClampedArray,
  width: number,
  height: number,
  clockwise = true
): { data: Uint8ClampedArray; width: number; height: number } {
  const newW = height;
  const newH = width;
  const out = new Uint8ClampedArray(srcRgba.length);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const nx = clockwise ? height - 1 - y : y;
      const ny = clockwise ? x : width - 1 - x;
      const srcO = (y * width + x) * 4;
      const dstO = (ny * newW + nx) * 4;
      out[dstO] = srcRgba[srcO];
      out[dstO + 1] = srcRgba[srcO + 1];
      out[dstO + 2] = srcRgba[srcO + 2];
      out[dstO + 3] = srcRgba[srcO + 3];
    }
  }

  return { data: out, width: newW, height: newH };
}

// ---------------------------------------------------------------------------
// Browser Canvas & Image Helpers
// ---------------------------------------------------------------------------

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unable to decode image'));
    img.src = src;
  });
}

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read file'));
    reader.readAsDataURL(file);
  });
}

export function mapSourceQuadToObjectCoverViewport(
  quad: DocumentQuad,
  videoWidth: number,
  videoHeight: number,
  viewportWidth: number,
  viewportHeight: number
): DocumentQuad {
  if (!videoWidth || !videoHeight || !viewportWidth || !viewportHeight) {
    return quad;
  }
  const videoRatio = videoWidth / videoHeight;
  const viewRatio = viewportWidth / viewportHeight;
  let renderedW = viewportWidth;
  let renderedH = viewportHeight;
  let offsetX = 0;
  let offsetY = 0;

  if (videoRatio > viewRatio) {
    renderedH = viewportHeight;
    renderedW = viewportHeight * videoRatio;
    offsetX = (viewportWidth - renderedW) * 0.5;
  } else {
    renderedW = viewportWidth;
    renderedH = viewportWidth / videoRatio;
    offsetY = (viewportHeight - renderedH) * 0.5;
  }

  const mapPt = (p: NormalizedPoint): NormalizedPoint => ({
    x: (p.x * renderedW + offsetX) / viewportWidth,
    y: (p.y * renderedH + offsetY) / viewportHeight,
  });

  return {
    tl: mapPt(quad.tl),
    tr: mapPt(quad.tr),
    br: mapPt(quad.br),
    bl: mapPt(quad.bl),
  };
}

export async function detectDocumentEdgesFromDataUrl(dataUrl: string): Promise<{
  quad: DocumentQuad;
  naturalWidth: number;
  naturalHeight: number;
  detected: boolean;
  confidence: number;
  shape: DetectedDocumentShape;
  isLowLight: boolean;
  isBlurry: boolean;
}> {
  const img = await loadImageElement(dataUrl);
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;

  const targetW = Math.min(240, naturalWidth);
  const scale = targetW / Math.max(1, naturalWidth);
  const targetH = Math.max(24, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      quad: createDefaultQuad(0.06),
      naturalWidth,
      naturalHeight,
      detected: false,
      confidence: 0,
      shape: 'none',
      isLowLight: false,
      isBlurry: false,
    };
  }
  ctx.drawImage(img, 0, 0, targetW, targetH);
  const imgData = ctx.getImageData(0, 0, targetW, targetH);
  const analysis = analyzeDocumentFrameRgba(imgData.data, targetW, targetH);
  const shape = analysis.detected
    ? classifyDocumentShape(naturalWidth, naturalHeight, analysis.quad)
    : 'none';
  return {
    quad: analysis.quad,
    naturalWidth,
    naturalHeight,
    detected: analysis.detected,
    confidence: analysis.confidence,
    shape,
    isLowLight: analysis.isLowLight,
    isBlurry: analysis.isBlurry,
  };
}

export async function renderProcessedDocumentPage(params: {
  sourceDataUrl: string;
  quad: DocumentQuad;
  rotationDeg: 0 | 90 | 180 | 270;
  filter: DocumentFilterMode;
  brightness?: number;
  contrast?: number;
  outputMime?: 'image/png' | 'image/jpeg';
  jpegQuality?: number;
}): Promise<{
  dataUrl: string;
  thumbnailDataUrl: string;
  width: number;
  height: number;
}> {
  const img = await loadImageElement(params.sourceDataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) {
    throw new Error('Canvas unavailable');
  }
  srcCtx.drawImage(img, 0, 0, srcW, srcH);

  const brightness = params.brightness ?? 0;
  const contrast = params.contrast ?? 0;

  // Fast path: untouched full-frame original with 0 rotation and default brightness/contrast preserves exact original pixels
  const isUntouched =
    params.rotationDeg === 0 &&
    params.filter === 'original' &&
    brightness === 0 &&
    contrast === 0 &&
    params.quad.tl.x <= 0.002 &&
    params.quad.tl.y <= 0.002 &&
    params.quad.tr.x >= 0.998 &&
    params.quad.tr.y <= 0.002 &&
    params.quad.br.x >= 0.998 &&
    params.quad.br.y >= 0.998 &&
    params.quad.bl.x <= 0.002 &&
    params.quad.bl.y >= 0.998;

  let outCanvas: HTMLCanvasElement;
  if (isUntouched) {
    outCanvas = srcCanvas;
  } else {
    const raw = srcCtx.getImageData(0, 0, srcW, srcH);
    let warped = warpPerspectiveRgba(raw.data, srcW, srcH, params.quad);

    const rotSteps = ((params.rotationDeg % 360) + 360) % 360 / 90;
    for (let s = 0; s < rotSteps; s++) {
      warped = rotateRgba90(warped.data, warped.width, warped.height, true);
    }

    const filtered = applyDocumentFilterToRgba(
      warped.data,
      warped.width,
      warped.height,
      params.filter,
      { brightness, contrast }
    );

    outCanvas = document.createElement('canvas');
    outCanvas.width = warped.width;
    outCanvas.height = warped.height;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) throw new Error('Canvas unavailable');
    const outImgData = outCtx.createImageData(warped.width, warped.height);
    outImgData.data.set(filtered);
    outCtx.putImageData(outImgData, 0, 0);
  }

  const mime = params.outputMime || 'image/png';
  const quality = params.jpegQuality ?? 0.98;
  const dataUrl =
    mime === 'image/jpeg'
      ? outCanvas.toDataURL('image/jpeg', quality)
      : outCanvas.toDataURL('image/png');

  // Lightweight 200px thumbnail for local list preview
  const thumbMax = 200;
  const tScale = Math.min(1, thumbMax / Math.max(outCanvas.width, outCanvas.height));
  const thumbW = Math.max(32, Math.round(outCanvas.width * tScale));
  const thumbH = Math.max(32, Math.round(outCanvas.height * tScale));
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = thumbW;
  thumbCanvas.height = thumbH;
  const thumbCtx = thumbCanvas.getContext('2d');
  thumbCtx?.drawImage(outCanvas, 0, 0, thumbW, thumbH);
  const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);

  return {
    dataUrl,
    thumbnailDataUrl,
    width: outCanvas.width,
    height: outCanvas.height,
  };
}

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return res.blob();
}

export async function convertDataUrlFormat(
  dataUrl: string,
  mimeType: 'image/jpeg' | 'image/png',
  quality = 0.98
): Promise<Blob> {
  const img = await loadImageElement(dataUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrlToBlob(dataUrl);
  if (mimeType === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(img, 0, 0, w, h);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Image conversion failed'));
      },
      mimeType,
      quality
    );
  });
}

export interface PdfPageInput {
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * Generates a multi-page PDF locally using bundled jsPDF.
 * Respects user-selected quality preset; 'original' preserves full resolution PNG/max quality.
 */
export async function buildMultiPagePdfBlob(
  pages: PdfPageInput[],
  qualityPreset: PdfQualityPreset
): Promise<Blob> {
  if (!pages.length) {
    throw new Error('At least one page is required to build PDF');
  }

  const first = pages[0];
  const firstW = Math.max(100, first.width || 1200);
  const firstH = Math.max(100, first.height || 1600);
  const pageWidthMm = 210;
  const firstHeightMm = (firstH / firstW) * pageWidthMm;

  const doc = new jsPDF({
    orientation: firstW > firstH ? 'landscape' : 'portrait',
    unit: 'mm',
    format: [pageWidthMm, firstHeightMm],
    compress: qualityPreset !== 'original',
  });

  const jpegQuality =
    qualityPreset === 'high' ? 0.92 : qualityPreset === 'balanced' ? 0.78 : 0.58;

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pw = Math.max(100, p.width || 1200);
    const ph = Math.max(100, p.height || 1600);
    const wMm = 210;
    const hMm = (ph / pw) * wMm;

    if (i > 0) {
      doc.addPage([wMm, hMm], pw > ph ? 'landscape' : 'portrait');
    }

    let imgPayload = p.dataUrl;
    let imgType: 'PNG' | 'JPEG' = imgPayload.startsWith('data:image/png') ? 'PNG' : 'JPEG';

    if (qualityPreset !== 'original' && typeof document !== 'undefined') {
      const blob = await convertDataUrlFormat(p.dataUrl, 'image/jpeg', jpegQuality);
      imgPayload = await readFileAsDataUrl(blob);
      imgType = 'JPEG';
    }

    doc.addImage(imgPayload, imgType, 0, 0, wMm, hMm, undefined, qualityPreset === 'original' ? 'NONE' : 'FAST');
  }

  return doc.output('blob');
}
