/**
 * Real-time browser visual card recognition engine across ALL ~22,131 Pokémon TCG cards.
 *
 * Bit-identical math to `scripts/build_visual_index.py`:
 *   - 48-byte record per card:
 *       [0..7]   64-bit 2D DCT pHash of Artwork region (x:9..91%, y:11..55%)
 *       [8..15]  64-bit 2D DCT pHash of Full interior card (x:7..93%, y:7..93%)
 *       [16..47] 32-D L2-normalized Spatial Opponent-Color Embedding (int8[-127..127])
 *
 * Includes:
 *   - Scene card-presence detector (rejects blank walls, desks, dark frames)
 *   - Sobel edge-profile card border auto-snapper
 *   - 7-crop spatial/scale hypothesis pyramid evaluated in <10ms across all 22,131 cards
 */

export const CANON_W = 64;
export const CANON_H = 88;
const RECORD_BYTES = 48;
const TCGDEX_ASSETS = 'https://assets.tcgdex.net/';

// [tcgdexId, displayName, setName, localId, primaryImgSuffix, fallbackEnImgSuffix]
type RawMetaTuple = [string, string, string, string, string, string?];

export interface VisualMatchCandidate {
  tcgdexId: string;
  name: string;
  setName: string;
  localId: string;
  officialImage: string;
  officialThumb: string;
  fallbackImage: string;
  fallbackThumb: string;
  score: number; // 0..100 similarity score
}

export interface FrameScanResult {
  hasCard: boolean;
  isMoving: boolean;
  edgeStrength: number;
  confident: boolean;
  topMatch: VisualMatchCandidate | null;
  candidates: VisualMatchCandidate[];
  detectedBox: { x: number; y: number; w: number; h: number } | null; // normalized 0..1 within ROI
}

interface LoadedVisualDb {
  count: number;
  hashesU32: Uint32Array; // 4 x uint32 per card (artHi, artLo, fullHi, fullLo)
  vecsI8: Int8Array;      // 32 x int8 per card
  meta: RawMetaTuple[];
}

let dbPromise: Promise<LoadedVisualDb> | null = null;

export function preloadVisualDatabase(): Promise<LoadedVisualDb> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const [binRes, metaRes] = await Promise.all([
        fetch('/card-visual-db.bin'),
        fetch('/card-visual-meta.json'),
      ]);
      if (!binRes.ok || !metaRes.ok) {
        throw new Error('Indice visivo delle carte non ancora disponibile.');
      }
      const [buf, meta] = await Promise.all([
        binRes.arrayBuffer(),
        metaRes.json() as Promise<RawMetaTuple[]>,
      ]);

      const bytes = new Uint8Array(buf);
      const count = Math.min(meta.length, Math.floor(bytes.byteLength / RECORD_BYTES));
      const dv = new DataView(buf);

      const hashesU32 = new Uint32Array(count * 4);
      const vecsI8 = new Int8Array(count * 32);

      for (let i = 0; i < count; i++) {
        const base = i * RECORD_BYTES;
        hashesU32[i * 4] = dv.getUint32(base, false);
        hashesU32[i * 4 + 1] = dv.getUint32(base + 4, false);
        hashesU32[i * 4 + 2] = dv.getUint32(base + 8, false);
        hashesU32[i * 4 + 3] = dv.getUint32(base + 12, false);

        for (let k = 0; k < 32; k++) {
          vecsI8[i * 32 + k] = dv.getInt8(base + 16 + k);
        }
      }

      return { count, hashesU32, vecsI8, meta };
    })().catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

// Precompute orthonormal 16x16 DCT-II matrix (exact match with Python)
const DCT16: Float64Array = (() => {
  const N = 16;
  const mat = new Float64Array(N * N);
  for (let k = 0; k < N; k++) {
    const alpha = k === 0 ? Math.sqrt(1 / N) : Math.sqrt(2 / N);
    for (let n = 0; n < N; n++) {
      mat[k * N + n] = alpha * Math.cos((Math.PI * (2 * n + 1) * k) / (2 * N));
    }
  }
  return mat;
})();

function boxPool(
  channel: Float64Array,
  W: number,
  H: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  gw: number,
  gh: number
): Float64Array {
  const px0 = x0 * W;
  const px1 = x1 * W;
  const py0 = y0 * H;
  const py1 = y1 * H;
  const out = new Float64Array(gw * gh);
  const stepX = (px1 - px0) / gw;
  const stepY = (py1 - py0) / gh;

  for (let gy = 0; gy < gh; gy++) {
    let sy0 = Math.round(py0 + gy * stepY);
    let sy1 = Math.max(sy0 + 1, Math.round(py0 + (gy + 1) * stepY));
    sy0 = Math.max(0, Math.min(H - 1, sy0));
    sy1 = Math.max(sy0 + 1, Math.min(H, sy1));

    for (let gx = 0; gx < gw; gx++) {
      let sx0 = Math.round(px0 + gx * stepX);
      let sx1 = Math.max(sx0 + 1, Math.round(px0 + (gx + 1) * stepX));
      sx0 = Math.max(0, Math.min(W - 1, sx0));
      sx1 = Math.max(sx0 + 1, Math.min(W, sx1));

      let sum = 0;
      let cnt = 0;
      for (let y = sy0; y < sy1; y++) {
        const row = y * W;
        for (let x = sx0; x < sx1; x++) {
          sum += channel[row + x];
          cnt++;
        }
      }
      out[gy * gw + gx] = cnt > 0 ? sum / cnt : 0;
    }
  }
  return out;
}

function percentilePair(values: Float64Array): [number, number] {
  const sorted = Float64Array.from(values).sort();
  const n = sorted.length;
  if (n === 0) return [0, 1];
  const idxLo = Math.min(n - 1, Math.max(0, Math.floor(0.05 * (n - 1))));
  const idxHi = Math.min(n - 1, Math.max(0, Math.floor(0.95 * (n - 1))));
  const lo = sorted[idxLo];
  const hi = sorted[idxHi] <= lo ? lo + 1 : sorted[idxHi];
  return [lo, hi];
}

function dctPhash64U32(grid16: Float64Array): [number, number] {
  // temp = DCT16 * grid16
  const temp = new Float64Array(256);
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 16; j++) {
      let s = 0;
      for (let k = 0; k < 16; k++) {
        s += DCT16[i * 16 + k] * grid16[k * 16 + j];
      }
      temp[i * 16 + j] = s;
    }
  }
  // block 8x8 = temp[0..7, :] * DCT16[0..7, :]^T
  const block = new Float64Array(64);
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      let s = 0;
      for (let k = 0; k < 16; k++) {
        s += temp[i * 16 + k] * DCT16[j * 16 + k];
      }
      block[i * 8 + j] = s;
    }
  }

  const ac = block.slice(1);
  const sortedAc = Float64Array.from(ac).sort();
  const med = 0.5 * (sortedAc[30] + sortedAc[31]); // median of 63 elements: index 31 -> exact median!
  const exactMed = sortedAc[31];
  void med;

  let acSum = 0;
  for (let i = 0; i < ac.length; i++) acSum += ac[i];

  let hi = 0;
  let lo = 0;
  for (let i = 0; i < 64; i++) {
    const bit = i === 0 ? (acSum >= 0 ? 1 : 0) : block[i] > exactMed ? 1 : 0;
    if (i < 32) {
      hi = ((hi << 1) | bit) >>> 0;
    } else {
      lo = ((lo << 1) | bit) >>> 0;
    }
  }
  return [hi >>> 0, lo >>> 0];
}

interface QueryDescriptor {
  artHi: number;
  artLo: number;
  fullHi: number;
  fullLo: number;
  vec: Int8Array;
}

export function extractQueryDescriptorFromRgba64x88(rgba: Uint8ClampedArray): QueryDescriptor {
  const N = CANON_W * CANON_H;
  const r = new Float64Array(N);
  const g = new Float64Array(N);
  const b = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    r[i] = rgba[i * 4];
    g[i] = rgba[i * 4 + 1];
    b[i] = rgba[i * 4 + 2];
  }

  const ix0 = Math.round(0.07 * CANON_W);
  const ix1 = Math.round(0.93 * CANON_W);
  const iy0 = Math.round(0.07 * CANON_H);
  const iy1 = Math.round(0.93 * CANON_H);
  const intCount = (ix1 - ix0) * (iy1 - iy0);

  const normChannel = (ch: Float64Array): Float64Array => {
    const interior = new Float64Array(intCount);
    let ptr = 0;
    for (let y = iy0; y < iy1; y++) {
      for (let x = ix0; x < ix1; x++) {
        interior[ptr++] = ch[y * CANON_W + x];
      }
    }
    const [lo, hi] = percentilePair(interior);
    let sum = 0;
    for (let i = 0; i < intCount; i++) {
      const c = Math.max(lo, Math.min(hi, interior[i]));
      interior[i] = c;
      sum += c;
    }
    const mean = sum / intCount;
    let varSum = 0;
    for (let i = 0; i < intCount; i++) {
      const d = interior[i] - mean;
      varSum += d * d;
    }
    const std = Math.sqrt(varSum / intCount);
    const out = new Float64Array(N);
    if (std < 1e-4) return out;

    for (let i = 0; i < N; i++) {
      const c = Math.max(lo, Math.min(hi, ch[i]));
      out[i] = (c - mean) / std;
    }
    return out;
  };

  const rn = normChannel(r);
  const gn = normChannel(g);
  const bn = normChannel(b);

  const luma = new Float64Array(N);
  const rgOpp = new Float64Array(N);
  const byOpp = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    luma[i] = 0.299 * rn[i] + 0.587 * gn[i] + 0.114 * bn[i];
    rgOpp[i] = rn[i] - gn[i];
    byOpp[i] = bn[i] - 0.5 * (rn[i] + gn[i]);
  }

  const art16 = boxPool(luma, CANON_W, CANON_H, 0.09, 0.11, 0.91, 0.55, 16, 16);
  const [artHi, artLo] = dctPhash64U32(art16);

  const full16 = boxPool(luma, CANON_W, CANON_H, 0.07, 0.07, 0.93, 0.93, 16, 16);
  const [fullHi, fullLo] = dctPhash64U32(full16);

  const vLuma = boxPool(luma, CANON_W, CANON_H, 0.10, 0.11, 0.90, 0.55, 4, 3);
  const vRg = boxPool(rgOpp, CANON_W, CANON_H, 0.10, 0.11, 0.90, 0.55, 4, 3);
  const vBy = boxPool(byOpp, CANON_W, CANON_H, 0.08, 0.08, 0.92, 0.92, 4, 2);

  const rawVec = new Float64Array(32);
  for (let i = 0; i < 12; i++) rawVec[i] = vLuma[i];
  for (let i = 0; i < 12; i++) rawVec[12 + i] = vRg[i] * 0.9;
  for (let i = 0; i < 8; i++) rawVec[24 + i] = vBy[i] * 0.85;

  let normSq = 0;
  for (let i = 0; i < 32; i++) normSq += rawVec[i] * rawVec[i];
  const norm = Math.sqrt(normSq);

  const vec = new Int8Array(32);
  if (norm > 1e-6) {
    for (let i = 0; i < 32; i++) {
      const q = Math.round((rawVec[i] / norm) * 127);
      vec[i] = Math.max(-127, Math.min(127, q));
    }
  }

  return { artHi, artLo, fullHi, fullLo, vec };
}

// Fast 32-bit SWAR popcount
function popcount32(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Searches all ~22,131 cards for a set of crop descriptors and merges best score per card.
 */
function searchMultiCropDescriptors(
  db: LoadedVisualDb,
  queries: QueryDescriptor[],
  topK = 12
): Array<{ index: number; score: number }> {
  const { count, hashesU32, vecsI8 } = db;
  const bestScores = new Float32Array(count);

  for (let qIdx = 0; qIdx < queries.length; qIdx++) {
    const q = queries[qIdx];
    const qVec = q.vec;

    for (let i = 0; i < count; i++) {
      const hBase = i * 4;
      const artDist =
        popcount32((q.artHi ^ hashesU32[hBase]) >>> 0) +
        popcount32((q.artLo ^ hashesU32[hBase + 1]) >>> 0);

      // Early skip obviously unrelated artwork (> 31 bits different out of 64)
      if (artDist > 31) continue;

      const fullDist =
        popcount32((q.fullHi ^ hashesU32[hBase + 2]) >>> 0) +
        popcount32((q.fullLo ^ hashesU32[hBase + 3]) >>> 0);

      const vBase = i * 32;
      let dot = 0;
      for (let k = 0; k < 32; k++) {
        dot += qVec[k] * vecsI8[vBase + k];
      }

      const artSim = 1 - artDist / 64;
      const fullSim = 1 - fullDist / 64;
      const colorSim = Math.max(0, Math.min(1, (dot / 16129 + 1) * 0.5));

      const score = (artSim * 0.46 + colorSim * 0.36 + fullSim * 0.18) * 100;
      if (score > bestScores[i]) {
        bestScores[i] = score;
      }
    }
  }

  // Extract topK indices cleanly
  const top: Array<{ index: number; score: number }> = [];
  let minTopScore = 0;

  for (let i = 0; i < count; i++) {
    const s = bestScores[i];
    if (s <= minTopScore && top.length >= topK) continue;
    top.push({ index: i, score: s });
    top.sort((a, b) => b.score - a.score);
    if (top.length > topK) top.pop();
    minTopScore = top[top.length - 1]?.score ?? 0;
  }

  return top;
}

/**
 * Detects whether a structured card is present inside an ROI image (160x224)
 * and attempts to snap onto strong left/right/top/bottom card borders.
 */
function analyzeRoiEdges(
  rgba: Uint8ClampedArray,
  W: number,
  H: number
): {
  edgeStrength: number;
  snappedBox: { x: number; y: number; w: number; h: number } | null;
} {
  const gray = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    gray[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  }

  const colEdges = new Float32Array(W);
  const rowEdges = new Float32Array(H);
  let interiorGradSum = 0;
  let interiorCount = 0;

  const ix0 = Math.floor(W * 0.18);
  const ix1 = Math.floor(W * 0.82);
  const iy0 = Math.floor(H * 0.18);
  const iy1 = Math.floor(H * 0.82);

  for (let y = 2; y < H - 2; y++) {
    for (let x = 2; x < W - 2; x++) {
      const gx = Math.abs(gray[y * W + x + 1] - gray[y * W + x - 1]);
      const gy = Math.abs(gray[(y + 1) * W + x] - gray[(y - 1) * W + x]);
      if (y > H * 0.15 && y < H * 0.85) colEdges[x] += gx;
      if (x > W * 0.15 && x < W * 0.85) rowEdges[y] += gy;

      if (x >= ix0 && x < ix1 && y >= iy0 && y < iy1) {
        interiorGradSum += gx + gy;
        interiorCount++;
      }
    }
  }

  const edgeStrength = interiorCount > 0 ? interiorGradSum / interiorCount : 0;

  // Look for strongest vertical border peaks in left [3%..26%] & right [74%..97%]
  let bestL = -1;
  let maxL = 0;
  for (let x = Math.floor(W * 0.03); x <= Math.floor(W * 0.26); x++) {
    const v = colEdges[x - 1] * 0.25 + colEdges[x] * 0.5 + colEdges[x + 1] * 0.25;
    if (v > maxL) {
      maxL = v;
      bestL = x;
    }
  }

  let bestR = -1;
  let maxR = 0;
  for (let x = Math.floor(W * 0.74); x <= Math.floor(W * 0.97); x++) {
    const v = colEdges[x - 1] * 0.25 + colEdges[x] * 0.5 + colEdges[x + 1] * 0.25;
    if (v > maxR) {
      maxR = v;
      bestR = x;
    }
  }

  let bestT = -1;
  let maxT = 0;
  for (let y = Math.floor(H * 0.03); y <= Math.floor(H * 0.26); y++) {
    const v = rowEdges[y - 1] * 0.25 + rowEdges[y] * 0.5 + rowEdges[y + 1] * 0.25;
    if (v > maxT) {
      maxT = v;
      bestT = y;
    }
  }

  let bestB = -1;
  let maxB = 0;
  for (let y = Math.floor(H * 0.74); y <= Math.floor(H * 0.97); y++) {
    const v = rowEdges[y - 1] * 0.25 + rowEdges[y] * 0.5 + rowEdges[y + 1] * 0.25;
    if (v > maxB) {
      maxB = v;
      bestB = y;
    }
  }

  const avgCol = colEdges.reduce((a, b) => a + b, 0) / W || 1;
  const avgRow = rowEdges.reduce((a, b) => a + b, 0) / H || 1;

  let snappedBox: { x: number; y: number; w: number; h: number } | null = null;
  if (
    bestL >= 0 &&
    bestR > bestL &&
    bestT >= 0 &&
    bestB > bestT &&
    maxL > avgCol * 1.45 &&
    maxR > avgCol * 1.45 &&
    maxT > avgRow * 1.35 &&
    maxB > avgRow * 1.35
  ) {
    const bw = (bestR - bestL) / W;
    const bh = (bestB - bestT) / H;
    const aspect = (bw * W) / (bh * H); // should be near 5/7 = 0.714
    if (bw >= 0.52 && bh >= 0.52 && aspect >= 0.58 && aspect <= 0.86) {
      snappedBox = { x: bestL / W, y: bestT / H, w: bw, h: bh };
    }
  }

  return { edgeStrength, snappedBox };
}

function tupleToCandidate(tuple: RawMetaTuple, score: number): VisualMatchCandidate {
  const [tcgdexId, name, setName, localId, primarySuffix, fallbackEnSuffix] = tuple;
  const primaryBase = primarySuffix.startsWith('http') ? primarySuffix : `${TCGDEX_ASSETS}${primarySuffix}`;
  const fallbackBase = fallbackEnSuffix
    ? fallbackEnSuffix.startsWith('http')
      ? fallbackEnSuffix
      : `${TCGDEX_ASSETS}${fallbackEnSuffix}`
    : primaryBase;

  return {
    tcgdexId,
    name,
    setName,
    localId,
    officialImage: `${primaryBase}/high.webp`,
    officialThumb: `${primaryBase}/low.webp`,
    fallbackImage: `${fallbackBase}/high.webp`,
    fallbackThumb: `${fallbackBase}/low.webp`,
    score: Math.round(score * 10) / 10,
  };
}

// Reusable offscreen working canvases + previous frame luma buffer for motion stability
let roiCanvas: HTMLCanvasElement | null = null;
let sampleCanvas: HTMLCanvasElement | null = null;
let prevRoiLuma: Uint8Array | null = null;

export function resetMotionTracker(): void {
  prevRoiLuma = null;
}

function ensureCanvases() {
  if (!roiCanvas) {
    roiCanvas = document.createElement('canvas');
    roiCanvas.width = 160;
    roiCanvas.height = 224;
  }
  if (!sampleCanvas) {
    sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = CANON_W;
    sampleCanvas.height = CANON_H;
  }
  return { roiCanvas, sampleCanvas };
}

/**
 * Evaluates a video/image crop rectangle against all 22,120 cards using:
 *  - ONE single GPU->CPU drawImage onto 160x224 (7x faster, prevents mobile GPU throttling)
 *  - Frame-to-frame motion gate (ignores blurred frames while swapping cards)
 *  - Edge auto-snapping + 7-crop spatial pyramid sampled purely from the 160x224 canvas
 */
export async function matchCardRegion(
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  requireCardPresence = true
): Promise<FrameScanResult> {
  const db = await preloadVisualDatabase();
  const { roiCanvas: rCan, sampleCanvas: sCan } = ensureCanvases();
  const rCtx = rCan.getContext('2d', { willReadFrequently: true });
  const sCtx = sCan.getContext('2d', { willReadFrequently: true });
  if (!rCtx || !sCtx) {
    return {
      hasCard: false,
      isMoving: false,
      edgeStrength: 0,
      confident: false,
      topMatch: null,
      candidates: [],
      detectedBox: null,
    };
  }

  // Single lightweight readback from the video element
  rCtx.drawImage(source, sx, sy, sw, sh, 0, 0, rCan.width, rCan.height);
  const roiData = rCtx.getImageData(0, 0, rCan.width, rCan.height).data;

  // Compute sub-sampled frame-to-frame motion delta (skip blurred moving hands/cards)
  if (requireCardPresence) {
    const sampleStep = 8;
    const totalPts = Math.ceil((rCan.width * rCan.height) / sampleStep);
    const currLuma = new Uint8Array(totalPts);
    let diffSum = 0;
    let pt = 0;
    for (let i = 0; i < rCan.width * rCan.height; i += sampleStep) {
      const l = (roiData[i * 4] * 77 + roiData[i * 4 + 1] * 150 + roiData[i * 4 + 2] * 29) >> 8;
      currLuma[pt] = l;
      if (prevRoiLuma && prevRoiLuma.length === totalPts) {
        diffSum += Math.abs(l - prevRoiLuma[pt]);
      }
      pt++;
    }
    const meanMotion = prevRoiLuma ? diffSum / Math.max(1, pt) : 0;
    prevRoiLuma = currLuma;

    if (meanMotion > 14.5) {
      return {
        hasCard: true,
        isMoving: true,
        edgeStrength: 0,
        confident: false,
        topMatch: null,
        candidates: [],
        detectedBox: null,
      };
    }
  }

  const { edgeStrength, snappedBox } = analyzeRoiEdges(roiData, rCan.width, rCan.height);

  // Reject blank tables/walls/out-of-focus frames during live continuous scan
  if (requireCardPresence && edgeStrength < 10.0) {
    return {
      hasCard: false,
      isMoving: false,
      edgeStrength,
      confident: false,
      topMatch: null,
      candidates: [],
      detectedBox: null,
    };
  }

  // Build 7-crop spatial/scale pyramid sampled from the already-captured 160x224 rCan (zero extra GPU video stalls!)
  const crops: Array<{ x: number; y: number; w: number; h: number }> = [
    { x: 0.08, y: 0.08, w: 0.84, h: 0.84 },
    { x: 0.00, y: 0.00, w: 1.00, h: 1.00 },
    { x: 0.13, y: 0.13, w: 0.74, h: 0.74 },
    { x: 0.18, y: 0.18, w: 0.64, h: 0.64 },
    { x: 0.08, y: 0.04, w: 0.84, h: 0.84 },
    { x: 0.08, y: 0.12, w: 0.84, h: 0.84 },
  ];
  if (snappedBox) {
    crops.unshift(snappedBox);
  }

  const descriptors: QueryDescriptor[] = crops.map((c) => {
    sCtx.drawImage(
      rCan,
      c.x * rCan.width,
      c.y * rCan.height,
      c.w * rCan.width,
      c.h * rCan.height,
      0,
      0,
      CANON_W,
      CANON_H
    );
    const rgba = sCtx.getImageData(0, 0, CANON_W, CANON_H).data;
    return extractQueryDescriptorFromRgba64x88(rgba);
  });

  const hits = searchMultiCropDescriptors(db, descriptors, 12);
  const candidates = hits
    .map((h) => {
      const cand = tupleToCandidate(db.meta[h.index], h.score);
      // Slight tie-breaker (+0.6) favoring physical printed TCG sets over digital-only TCG Pocket IDs (A1/A2/A3/P-A)
      const isPocketDigital = /^(?:[AB]\d|P-A)/i.test(cand.tcgdexId);
      return isPocketDigital ? cand : { ...cand, score: Math.round((cand.score + 0.6) * 10) / 10 };
    })
    .sort((a, b) => b.score - a.score);

  const top1 = candidates[0] || null;
  // Compare top1 against highest-scoring candidate with a DIFFERENT card name
  // (because reprints/holo promos of the exact same art share identical artwork!)
  const nextDistinct = candidates.find((c) => c.tcgdexId !== top1?.tcgdexId && c.name !== top1?.name);
  const margin = top1 && nextDistinct ? top1.score - nextDistinct.score : top1 ? 10 : 0;

  // Also check if two different sets share the EXACT same score (e.g. Base Set vs Base Set 2 reprint):
  // if top2 has virtually identical score (< 1.2 gap), mark uncertain so user picks the exact set!
  const top2Any = candidates[1] || null;
  const setAmbiguous = top1 && top2Any ? top1.score - top2Any.score < 1.1 : false;

  const confident = Boolean(
    top1 &&
      top1.score >= 76.5 &&
      margin >= 2.5 &&
      !setAmbiguous
  );

  return {
    hasCard: true,
    isMoving: false,
    edgeStrength,
    confident,
    topMatch: top1,
    candidates,
    detectedBox: snappedBox,
  };
}
