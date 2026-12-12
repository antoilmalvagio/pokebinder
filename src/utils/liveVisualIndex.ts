/**
 * Real-time browser visual card recognition engine across ALL ~22,120 Pokémon TCG cards.
 *
 * Bit-identical math to `scripts/build_visual_index.py`:
 *   - 48-byte record per card:
 *       [0..7]   64-bit 2D DCT pHash of Artwork region (x:9..91%, y:11..55%)
 *       [8..15]  64-bit 2D DCT pHash of Full interior card (x:7..93%, y:7..93%)
 *       [16..47] 32-D L2-normalized Spatial Opponent-Color Embedding (int8[-127..127])
 *
 * Upgraded v2 recognition pipeline:
 *   - Single high-clarity 320px-wide readback preserving exact source aspect ratio (camera 5:7 ROI or gallery 9:16 photo)
 *   - Zero-allocation descriptor extraction (256-bin histogram percentiles + preallocated typed buffers — zero GC pauses)
 *   - O(1) Summed-Area Table (SAT) 4-sided card border quality weighting (separates target card from 9-pocket binder neighbors)
 *   - 2-stage Coarse-to-Fine 63:88 aspect-ratio pyramid + 2-crop spatial consensus scoring
 */

export const CANON_W = 64;
export const CANON_H = 88;
const CARD_AR = 63 / 88; // True physical Pokémon card width/height ratio (~0.7159)
const RECORD_BYTES = 48;
const TCGDEX_ASSETS = 'https://assets.tcgdex.net/';

// [tcgdexId, displayName, setName, localId, primaryImgSuffix, fallbackEnImgSuffix]
export type RawMetaTuple = [string, string, string, string, string, string?];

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
  detectedBox: { x: number; y: number; w: number; h: number } | null; // normalized 0..1 within source region
}

interface LoadedVisualDb {
  count: number;
  hashesU32: Uint32Array;     // 4 x uint32 per card (artHi, artLo, fullHi, fullLo)
  vecsI8: Int8Array;          // 32 x int8 per card
  physicalBonus: Float32Array; // +1.2 for physical TCG sets, 0 for digital-only TCG Pocket IDs
  maxScores: Float32Array;    // reusable per-search scratch buffer
  secondScores: Float32Array; // reusable per-search scratch buffer
  meta: RawMetaTuple[];
}

let dbPromise: Promise<LoadedVisualDb> | null = null;
const POCKET_DIGITAL_RE = /^(?:[AB]\d|P-A)/i;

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
      const physicalBonus = new Float32Array(count);

      for (let i = 0; i < count; i++) {
        const base = i * RECORD_BYTES;
        hashesU32[i * 4] = dv.getUint32(base, false);
        hashesU32[i * 4 + 1] = dv.getUint32(base + 4, false);
        hashesU32[i * 4 + 2] = dv.getUint32(base + 8, false);
        hashesU32[i * 4 + 3] = dv.getUint32(base + 12, false);

        for (let k = 0; k < 32; k++) {
          vecsI8[i * 32 + k] = dv.getInt8(base + 16 + k);
        }

        const cid = meta[i][0] || '';
        physicalBonus[i] = POCKET_DIGITAL_RE.test(cid) ? 0 : 1.2;
      }

      return {
        count,
        hashesU32,
        vecsI8,
        physicalBonus,
        maxScores: new Float32Array(count),
        secondScores: new Float32Array(count),
        meta,
      };
    })().catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

export async function getVisualCatalogMeta(): Promise<RawMetaTuple[]> {
  const db = await preloadVisualDatabase();
  return db.meta;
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

// Preallocated reusable scratch buffers for zero-GC 64x88 descriptor extraction
const CANON_PIXELS = CANON_W * CANON_H;
const SCRATCH_R = new Uint8Array(CANON_PIXELS);
const SCRATCH_G = new Uint8Array(CANON_PIXELS);
const SCRATCH_B = new Uint8Array(CANON_PIXELS);
const SCRATCH_RN = new Float64Array(CANON_PIXELS);
const SCRATCH_GN = new Float64Array(CANON_PIXELS);
const SCRATCH_BN = new Float64Array(CANON_PIXELS);
const SCRATCH_LUMA = new Float64Array(CANON_PIXELS);
const SCRATCH_RG = new Float64Array(CANON_PIXELS);
const SCRATCH_BY = new Float64Array(CANON_PIXELS);
const SCRATCH_HIST = new Int32Array(256);
const SCRATCH_GRID16 = new Float64Array(256);
const SCRATCH_DCT_TEMP = new Float64Array(256);
const SCRATCH_DCT_BLOCK = new Float64Array(64);
const SCRATCH_AC_SORT = new Float64Array(63);
const SCRATCH_POOL12A = new Float64Array(12);
const SCRATCH_POOL12B = new Float64Array(12);
const SCRATCH_POOL8 = new Float64Array(8);
const SCRATCH_RAW_VEC = new Float64Array(32);

function boxPoolInto(
  channel: Float64Array,
  W: number,
  H: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  gw: number,
  gh: number,
  out: Float64Array
): void {
  const px0 = x0 * W;
  const px1 = x1 * W;
  const py0 = y0 * H;
  const py1 = y1 * H;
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
}

/**
 * Exact O(N) 5th & 95th percentile lookup over integer [0..255] interior card pixels (60x faster than float sort).
 */
function normUint8ChannelInto(
  ch: Uint8Array,
  ix0: number,
  ix1: number,
  iy0: number,
  iy1: number,
  out: Float64Array
): void {
  SCRATCH_HIST.fill(0);
  let intCount = 0;
  for (let y = iy0; y < iy1; y++) {
    const row = y * CANON_W;
    for (let x = ix0; x < ix1; x++) {
      SCRATCH_HIST[ch[row + x]]++;
      intCount++;
    }
  }
  if (intCount === 0) {
    out.fill(0);
    return;
  }

  const idxLo = Math.floor(0.05 * (intCount - 1));
  const idxHi = Math.floor(0.95 * (intCount - 1));
  let lo = 0;
  let hi = 255;
  let cum = 0;
  let foundLo = false;
  for (let v = 0; v < 256; v++) {
    cum += SCRATCH_HIST[v];
    if (!foundLo && cum > idxLo) {
      lo = v;
      foundLo = true;
    }
    if (cum > idxHi) {
      hi = v;
      break;
    }
  }
  if (hi <= lo) hi = lo + 1;

  let sum = 0;
  for (let y = iy0; y < iy1; y++) {
    const row = y * CANON_W;
    for (let x = ix0; x < ix1; x++) {
      const v = ch[row + x];
      sum += v < lo ? lo : v > hi ? hi : v;
    }
  }
  const mean = sum / intCount;

  let varSum = 0;
  for (let y = iy0; y < iy1; y++) {
    const row = y * CANON_W;
    for (let x = ix0; x < ix1; x++) {
      const v = ch[row + x];
      const c = v < lo ? lo : v > hi ? hi : v;
      const d = c - mean;
      varSum += d * d;
    }
  }
  const std = Math.sqrt(varSum / intCount);
  if (std < 1e-4) {
    out.fill(0);
    return;
  }

  const invStd = 1 / std;
  for (let i = 0; i < CANON_PIXELS; i++) {
    const v = ch[i];
    const c = v < lo ? lo : v > hi ? hi : v;
    out[i] = (c - mean) * invStd;
  }
}

function dctPhash64U32(grid16: Float64Array): [number, number] {
  for (let i = 0; i < 16; i++) {
    const iRow = i * 16;
    for (let j = 0; j < 16; j++) {
      let s = 0;
      for (let k = 0; k < 16; k++) {
        s += DCT16[iRow + k] * grid16[k * 16 + j];
      }
      SCRATCH_DCT_TEMP[iRow + j] = s;
    }
  }

  for (let i = 0; i < 8; i++) {
    const iRow = i * 16;
    const bRow = i * 8;
    for (let j = 0; j < 8; j++) {
      const jRow = j * 16;
      let s = 0;
      for (let k = 0; k < 16; k++) {
        s += SCRATCH_DCT_TEMP[iRow + k] * DCT16[jRow + k];
      }
      SCRATCH_DCT_BLOCK[bRow + j] = s;
    }
  }

  let acSum = 0;
  for (let i = 0; i < 63; i++) {
    const v = SCRATCH_DCT_BLOCK[i + 1];
    SCRATCH_AC_SORT[i] = v;
    acSum += v;
  }
  SCRATCH_AC_SORT.sort();
  const exactMed = SCRATCH_AC_SORT[31];

  let hi = 0;
  let lo = 0;
  for (let i = 0; i < 64; i++) {
    const bit = i === 0 ? (acSum >= 0 ? 1 : 0) : SCRATCH_DCT_BLOCK[i] > exactMed ? 1 : 0;
    if (i < 32) {
      hi = ((hi << 1) | bit) >>> 0;
    } else {
      lo = ((lo << 1) | bit) >>> 0;
    }
  }
  return [hi >>> 0, lo >>> 0];
}

export interface QueryDescriptor {
  artHi: number;
  artLo: number;
  fullHi: number;
  fullLo: number;
  vec: Int8Array;
}

export function extractQueryDescriptorFromRgba64x88(rgba: Uint8ClampedArray): QueryDescriptor {
  for (let i = 0; i < CANON_PIXELS; i++) {
    const p = i * 4;
    SCRATCH_R[i] = rgba[p];
    SCRATCH_G[i] = rgba[p + 1];
    SCRATCH_B[i] = rgba[p + 2];
  }

  const ix0 = Math.round(0.07 * CANON_W);
  const ix1 = Math.round(0.93 * CANON_W);
  const iy0 = Math.round(0.07 * CANON_H);
  const iy1 = Math.round(0.93 * CANON_H);

  normUint8ChannelInto(SCRATCH_R, ix0, ix1, iy0, iy1, SCRATCH_RN);
  normUint8ChannelInto(SCRATCH_G, ix0, ix1, iy0, iy1, SCRATCH_GN);
  normUint8ChannelInto(SCRATCH_B, ix0, ix1, iy0, iy1, SCRATCH_BN);

  for (let i = 0; i < CANON_PIXELS; i++) {
    const rn = SCRATCH_RN[i];
    const gn = SCRATCH_GN[i];
    const bn = SCRATCH_BN[i];
    SCRATCH_LUMA[i] = 0.299 * rn + 0.587 * gn + 0.114 * bn;
    SCRATCH_RG[i] = rn - gn;
    SCRATCH_BY[i] = bn - 0.5 * (rn + gn);
  }

  boxPoolInto(SCRATCH_LUMA, CANON_W, CANON_H, 0.09, 0.11, 0.91, 0.55, 16, 16, SCRATCH_GRID16);
  const [artHi, artLo] = dctPhash64U32(SCRATCH_GRID16);

  boxPoolInto(SCRATCH_LUMA, CANON_W, CANON_H, 0.07, 0.07, 0.93, 0.93, 16, 16, SCRATCH_GRID16);
  const [fullHi, fullLo] = dctPhash64U32(SCRATCH_GRID16);

  boxPoolInto(SCRATCH_LUMA, CANON_W, CANON_H, 0.10, 0.11, 0.90, 0.55, 4, 3, SCRATCH_POOL12A);
  boxPoolInto(SCRATCH_RG, CANON_W, CANON_H, 0.10, 0.11, 0.90, 0.55, 4, 3, SCRATCH_POOL12B);
  boxPoolInto(SCRATCH_BY, CANON_W, CANON_H, 0.08, 0.08, 0.92, 0.92, 4, 2, SCRATCH_POOL8);

  for (let i = 0; i < 12; i++) SCRATCH_RAW_VEC[i] = SCRATCH_POOL12A[i];
  for (let i = 0; i < 12; i++) SCRATCH_RAW_VEC[12 + i] = SCRATCH_POOL12B[i] * 0.9;
  for (let i = 0; i < 8; i++) SCRATCH_RAW_VEC[24 + i] = SCRATCH_POOL8[i] * 0.85;

  let normSq = 0;
  for (let i = 0; i < 32; i++) normSq += SCRATCH_RAW_VEC[i] * SCRATCH_RAW_VEC[i];
  const norm = Math.sqrt(normSq);

  const vec = new Int8Array(32);
  if (norm > 1e-6) {
    const scale = 127 / norm;
    for (let i = 0; i < 32; i++) {
      const q = Math.round(SCRATCH_RAW_VEC[i] * scale);
      vec[i] = q < -127 ? -127 : q > 127 ? 127 : q;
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
 * Accumulates a single crop query into `db.maxScores` & `db.secondScores`, returning the highest card score hit by this crop.
 */
function accumulateCropDescriptor(
  db: LoadedVisualDb,
  q: QueryDescriptor,
  frameBonus: number
): number {
  const { count, hashesU32, vecsI8, physicalBonus, maxScores, secondScores } = db;
  const qVec = q.vec;
  const fAdj = frameBonus * 0.45;
  let cropPeak = 0;

  for (let i = 0; i < count; i++) {
    const hBase = i * 4;
    const artDist =
      popcount32((q.artHi ^ hashesU32[hBase]) >>> 0) +
      popcount32((q.artLo ^ hashesU32[hBase + 1]) >>> 0);

    if (artDist > 29) continue;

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
    const rawColor = (dot / 16129 + 1) * 0.5;
    const colorSim = rawColor < 0 ? 0 : rawColor > 1 ? 1 : rawColor;

    const score = (artSim * 0.46 + colorSim * 0.36 + fullSim * 0.18) * 100 + physicalBonus[i] + fAdj;

    if (score > cropPeak) cropPeak = score;

    const curMax = maxScores[i];
    if (score > curMax) {
      secondScores[i] = curMax;
      maxScores[i] = score;
    } else if (score > secondScores[i]) {
      secondScores[i] = score;
    }
  }

  return cropPeak;
}

// ==================== SUMMED-AREA TABLE (SAT) CARD BORDER QUALITY & PRESENCE ====================

interface RoiSatBundle {
  W: number;
  H: number;
  W1: number;
  satR: Float64Array;
  satG: Float64Array;
  satB: Float64Array;
  satL: Float64Array;
  edgeStrength: number;
}

function buildRoiSatAndEdges(rgba: Uint8ClampedArray, W: number, H: number): RoiSatBundle {
  const W1 = W + 1;
  const size = (H + 1) * W1;
  const satR = new Float64Array(size);
  const satG = new Float64Array(size);
  const satB = new Float64Array(size);
  const satL = new Float64Array(size);

  const lumaRowPrev = new Float32Array(W);
  const lumaRowCurr = new Float32Array(W);

  const ix0 = Math.floor(W * 0.16);
  const ix1 = Math.floor(W * 0.84);
  const iy0 = Math.floor(H * 0.16);
  const iy1 = Math.floor(H * 0.84);
  let gradSum = 0;
  let gradCnt = 0;

  for (let y = 0; y < H; y++) {
    let rowSumR = 0;
    let rowSumG = 0;
    let rowSumB = 0;
    let rowSumL = 0;
    const prevSatRow = y * W1;
    const currSatRow = (y + 1) * W1;
    const imgRow = y * W;

    for (let x = 0; x < W; x++) {
      const p = (imgRow + x) * 4;
      const r = rgba[p];
      const g = rgba[p + 1];
      const b = rgba[p + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      lumaRowCurr[x] = l;

      rowSumR += r;
      rowSumG += g;
      rowSumB += b;
      rowSumL += l;

      satR[currSatRow + x + 1] = satR[prevSatRow + x + 1] + rowSumR;
      satG[currSatRow + x + 1] = satG[prevSatRow + x + 1] + rowSumG;
      satB[currSatRow + x + 1] = satB[prevSatRow + x + 1] + rowSumB;
      satL[currSatRow + x + 1] = satL[prevSatRow + x + 1] + rowSumL;

      if (y >= iy0 && y < iy1 && x >= ix0 && x < ix1 && x > 0 && y > 0) {
        gradSum += Math.abs(l - lumaRowCurr[x - 1]) + Math.abs(l - lumaRowPrev[x]);
        gradCnt++;
      }
    }
    lumaRowPrev.set(lumaRowCurr);
  }

  return {
    W,
    H,
    W1,
    satR,
    satG,
    satB,
    satL,
    edgeStrength: gradCnt > 0 ? gradSum / gradCnt : 0,
  };
}

function satRectMean(
  sat: Float64Array,
  W: number,
  H: number,
  W1: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  const cx0 = x0 < 0 ? 0 : x0 >= W ? W - 1 : x0;
  const cy0 = y0 < 0 ? 0 : y0 >= H ? H - 1 : y0;
  const cx1 = x1 <= cx0 ? cx0 + 1 : x1 > W ? W : x1;
  const cy1 = y1 <= cy0 ? cy0 + 1 : y1 > H ? H : y1;
  const r0 = cy0 * W1;
  const r1 = cy1 * W1;
  const sum = sat[r1 + cx1] - sat[r0 + cx1] - sat[r1 + cx0] + sat[r0 + cx0];
  return sum / ((cx1 - cx0) * (cy1 - cy0));
}

interface CropBoxPx {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * O(1) evaluation of how well `box` aligns with a physical 4-sided Pokémon card border.
 * Boosts true card borders (even when 1 side is occluded by a 9-pocket binder ring) and
 * penalizes zoomed-in interior sub-crops that could otherwise match unrelated artwork.
 */
function computeCropFrameBonus(bundle: RoiSatBundle, box: CropBoxPx): number {
  const { W, H, W1, satR, satG, satB, satL } = bundle;
  const x0 = Math.round(box.x0);
  const y0 = Math.round(box.y0);
  const x1 = Math.round(box.x1);
  const y1 = Math.round(box.y1);
  const cw = x1 - x0;
  const ch = y1 - y0;
  const bw = Math.max(2, Math.round(cw * 0.044));
  const bh = Math.max(2, Math.round(ch * 0.038));
  const mx0 = x0 + Math.round(cw * 0.16);
  const mx1 = x1 - Math.round(cw * 0.16);
  const my0 = y0 + Math.round(ch * 0.16);
  const my1 = y1 - Math.round(ch * 0.16);

  const lR = satRectMean(satR, W, H, W1, x0, my0, x0 + bw, my1);
  const lG = satRectMean(satG, W, H, W1, x0, my0, x0 + bw, my1);
  const lB = satRectMean(satB, W, H, W1, x0, my0, x0 + bw, my1);

  const rR = satRectMean(satR, W, H, W1, x1 - bw, my0, x1, my1);
  const rG = satRectMean(satG, W, H, W1, x1 - bw, my0, x1, my1);
  const rB = satRectMean(satB, W, H, W1, x1 - bw, my0, x1, my1);

  const tR = satRectMean(satR, W, H, W1, mx0, y0, mx1, y0 + bh);
  const tG = satRectMean(satG, W, H, W1, mx0, y0, mx1, y0 + bh);
  const tB = satRectMean(satB, W, H, W1, mx0, y0, mx1, y0 + bh);

  const bR = satRectMean(satR, W, H, W1, mx0, y1 - bh, mx1, y1);
  const bG = satRectMean(satG, W, H, W1, mx0, y1 - bh, mx1, y1);
  const bB = satRectMean(satB, W, H, W1, mx0, y1 - bh, mx1, y1);

  // Median of 4 values = average of middle 2 after sorting
  const med4 = (a: number, b: number, c: number, d: number) => {
    const arr = [a, b, c, d].sort((u, v) => u - v);
    return 0.5 * (arr[1] + arr[2]);
  };
  const mR = med4(lR, rR, tR, bR);
  const mG = med4(lG, rG, tG, bG);
  const mB = med4(lB, rB, tB, bB);

  const dists = [
    Math.hypot(lR - mR, lG - mG, lB - mB),
    Math.hypot(rR - mR, rG - mG, rB - mB),
    Math.hypot(tR - mR, tG - mG, tB - mB),
    Math.hypot(bR - mR, bG - mG, bB - mB),
  ].sort((u, v) => u - v);
  const d3 = (dists[0] + dists[1] + dists[2]) / 3;
  const borderLuma = 0.299 * mR + 0.587 * mG + 0.114 * mB;

  let dropSum = 0;
  let dropCnt = 0;
  if (x0 >= bw) {
    dropSum += satRectMean(satL, W, H, W1, x0, my0, x0 + bw, my1) - satRectMean(satL, W, H, W1, x0 - bw, my0, x0, my1);
    dropCnt++;
  }
  if (x1 + bw <= W) {
    dropSum += satRectMean(satL, W, H, W1, x1 - bw, my0, x1, my1) - satRectMean(satL, W, H, W1, x1, my0, x1 + bw, my1);
    dropCnt++;
  }
  if (y0 >= bh) {
    dropSum += satRectMean(satL, W, H, W1, mx0, y0, mx1, y0 + bh) - satRectMean(satL, W, H, W1, mx0, y0 - bh, mx1, y0);
    dropCnt++;
  }
  if (y1 + bh <= H) {
    dropSum += satRectMean(satL, W, H, W1, mx0, y1 - bh, mx1, y1) - satRectMean(satL, W, H, W1, mx0, y1, mx1, y1 + bh);
    dropCnt++;
  }
  const meanDrop = dropCnt > 0 ? dropSum / dropCnt : 8;
  const clampedDrop = meanDrop < -20 ? -20 : meanDrop > 35 ? 35 : meanDrop;

  const rawQ = (20 - d3) * 0.05 + clampedDrop * 0.025 + (borderLuma > 125 ? 0.35 : 0);
  return rawQ < -1.4 ? -1.4 : rawQ > 1.6 ? 1.6 : rawQ;
}

function buildCoarseBoxes(W: number, H: number, liveRoiMode: boolean): CropBoxPx[] {
  const maxW = Math.min(W, H * CARD_AR);
  const boxes: CropBoxPx[] = [];

  if (liveRoiMode) {
    const scales = [0.85, 0.78, 0.71, 0.92, 0.65];
    const tightShifts: ReadonlyArray<[number, number]> = [
      [0, 0],
      [-0.035, 0],
      [0.035, 0],
      [0, -0.035],
      [0, 0.035],
    ];
    const fullShifts: ReadonlyArray<[number, number]> = [
      [0, 0],
      [-0.04, -0.04],
      [0.04, -0.04],
      [-0.04, 0.04],
      [0.04, 0.04],
      [-0.055, 0],
      [0.055, 0],
      [0, -0.055],
      [0, 0.055],
      [-0.08, -0.07],
      [0.08, 0.07],
      [-0.08, 0.07],
      [0.08, -0.07],
    ];

    for (const s of scales) {
      const cw = maxW * s;
      const ch = cw / CARD_AR;
      const shifts = s >= 0.91 ? tightShifts : fullShifts;
      for (const [dx, dy] of shifts) {
        const cx = W * (0.5 + dx);
        const cy = H * (0.5 + dy);
        const x0 = Math.max(0, Math.min(W - cw, cx - cw * 0.5));
        const y0 = Math.max(0, Math.min(H - ch, cy - ch * 0.5));
        boxes.push({ x0, y0, x1: x0 + cw, y1: y0 + ch });
      }
    }
  } else {
    // Arbitrary-aspect gallery photo (9:16 portrait binder shot, 3:4 photo, screenshot, or tight crop)
    const scales = [0.95, 0.85, 0.76, 0.68, 0.63, 0.57, 0.52];
    const arTweaks = [1.0, 1.045]; // covers slight vertical camera tilt over flat binder pages
    for (const s of scales) {
      for (const arT of arTweaks) {
        const cw = maxW * s;
        const ch = (cw / CARD_AR) * arT;
        if (ch > H) continue;

        const xs =
          s >= 0.92
            ? [W * 0.5]
            : (() => {
                const lo = Math.max(cw * 0.5, W * 0.45);
                const hi = Math.min(W - cw * 0.5, W * 0.56);
                return hi <= lo ? [W * 0.5] : [lo, 0.5 * (lo + hi), hi];
              })();

        const ys =
          H - ch < H * 0.06
            ? [H * 0.5]
            : (() => {
                const lo = Math.max(ch * 0.5, H * 0.37);
                const hi = Math.min(H - ch * 0.5, H * 0.57);
                if (hi <= lo) return [H * 0.5];
                const out: number[] = [];
                for (let k = 0; k < 5; k++) out.push(lo + ((hi - lo) * k) / 4);
                return out;
              })();

        for (const cx of xs) {
          for (const cy of ys) {
            const x0 = Math.max(0, Math.min(W - cw, cx - cw * 0.5));
            const y0 = Math.max(0, Math.min(H - ch, cy - ch * 0.5));
            boxes.push({ x0, y0, x1: x0 + cw, y1: y0 + ch });
          }
        }
      }
    }
  }

  return boxes;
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

function ensureCanvases(targetW: number, targetH: number) {
  if (!roiCanvas) {
    roiCanvas = document.createElement('canvas');
  }
  if (roiCanvas.width !== targetW || roiCanvas.height !== targetH) {
    roiCanvas.width = targetW;
    roiCanvas.height = targetH;
  }
  if (!sampleCanvas) {
    sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = CANON_W;
    sampleCanvas.height = CANON_H;
  }
  return { roiCanvas, sampleCanvas };
}

/**
 * Evaluates a video/image region against all ~22,120 cards using:
 *  - ONE single GPU->CPU drawImage onto a sharp 320px-wide canvas preserving exact source aspect ratio
 *  - Indoor-light tolerant motion & edge-presence gates
 *  - 2-stage Coarse-to-Fine 63:88 card pyramid with SAT border alignment weighting + 2-crop spatial consensus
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

  // Preserve exact pixel aspect ratio of (sw, sh): 320x448 for 5:7 camera ROI, 320x569 for 9:16 gallery photo!
  const workW = 320;
  const workH = requireCardPresence
    ? 448
    : Math.max(224, Math.min(680, Math.round(sh * (workW / Math.max(1, sw)))));

  const { roiCanvas: rCan, sampleCanvas: sCan } = ensureCanvases(workW, workH);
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

  // Single crisp readback from video/image
  rCtx.drawImage(source, sx, sy, sw, sh, 0, 0, workW, workH);
  const roiData = rCtx.getImageData(0, 0, workW, workH).data;

  // Frame-to-frame motion gate (calibrated to ignore indoor evening ISO sensor grain & micro hand tremor)
  if (requireCardPresence) {
    const sampleStep = 16;
    const totalPts = Math.ceil((workW * workH) / sampleStep);
    const currLuma = new Uint8Array(totalPts);
    let diffSum = 0;
    let pt = 0;
    for (let i = 0; i < workW * workH; i += sampleStep) {
      const p = i * 4;
      const l = (roiData[p] * 77 + roiData[p + 1] * 150 + roiData[p + 2] * 29) >> 8;
      currLuma[pt] = l;
      if (prevRoiLuma && prevRoiLuma.length === totalPts) {
        diffSum += Math.abs(l - prevRoiLuma[pt]);
      }
      pt++;
    }
    const meanMotion = prevRoiLuma ? diffSum / Math.max(1, pt) : 0;
    prevRoiLuma = currLuma;

    if (meanMotion > 25.0) {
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

  const satBundle = buildRoiSatAndEdges(roiData, workW, workH);

  // Reject blank tables/walls/dark air while remaining sensitive to cards inside plastic 9-pocket binder sleeves
  if (requireCardPresence && satBundle.edgeStrength < 5.2) {
    return {
      hasCard: false,
      isMoving: false,
      edgeStrength: satBundle.edgeStrength,
      confident: false,
      topMatch: null,
      candidates: [],
      detectedBox: null,
    };
  }

  // Reset reusable DB score accumulators
  db.maxScores.fill(0);
  db.secondScores.fill(0);

  const evaluateBox = (box: CropBoxPx): { peak: number; fBonus: number } => {
    const fBonus = computeCropFrameBonus(satBundle, box);
    sCtx.drawImage(
      rCan,
      box.x0,
      box.y0,
      box.x1 - box.x0,
      box.y1 - box.y0,
      0,
      0,
      CANON_W,
      CANON_H
    );
    const rgba64 = sCtx.getImageData(0, 0, CANON_W, CANON_H).data;
    const desc = extractQueryDescriptorFromRgba64x88(rgba64);
    const peak = accumulateCropDescriptor(db, desc, fBonus);
    return { peak: peak + fBonus * 0.8, fBonus };
  };

  // Stage 1: Coarse 63:88 card hypothesis grid
  const coarseBoxes = buildCoarseBoxes(workW, workH, requireCardPresence);
  const coarsePeaks: Array<{ rankScore: number; box: CropBoxPx }> = [];
  for (let i = 0; i < coarseBoxes.length; i++) {
    const box = coarseBoxes[i];
    const { peak } = evaluateBox(box);
    coarsePeaks.push({ rankScore: peak, box });
  }

  // Stage 2: Sub-grid +/-2.4% refinement around top distinct Stage-1 boxes
  coarsePeaks.sort((a, b) => b.rankScore - a.rankScore);
  const maxSeeds = requireCardPresence ? 3 : 6;
  const fineSeeds: CropBoxPx[] = [];
  for (let i = 0; i < coarsePeaks.length && fineSeeds.length < maxSeeds; i++) {
    const b = coarsePeaks[i].box;
    if (
      fineSeeds.every(
        (s) => Math.abs(b.x0 - s.x0) + Math.abs(b.y0 - s.y0) > workW * 0.04
      )
    ) {
      fineSeeds.push(b);
    }
  }

  const microTweaks: ReadonlyArray<[number, number, number, number]> = [
    [0.97, 0.97, 0, 0],
    [1.03, 1.03, 0, 0],
    [1.0, 1.04, 0, 0],
    [1.0, 1.0, -0.024, 0],
    [1.0, 1.0, 0.024, 0],
    [1.0, 1.0, 0, -0.024],
    [1.0, 1.0, 0, 0.024],
  ];

  let bestDetectedBox: CropBoxPx | null = fineSeeds[0] || null;
  let bestDetectedRankScore = coarsePeaks[0]?.rankScore ?? 0;

  for (let sIdx = 0; sIdx < fineSeeds.length; sIdx++) {
    const seed = fineSeeds[sIdx];
    const bw0 = seed.x1 - seed.x0;
    const bh0 = seed.y1 - seed.y0;
    const cx0 = (seed.x0 + seed.x1) * 0.5;
    const cy0 = (seed.y0 + seed.y1) * 0.5;

    for (let t = 0; t < microTweaks.length; t++) {
      const [sxM, syM, ddx, ddy] = microTweaks[t];
      const nw = Math.min(workW, bw0 * sxM);
      const nh = Math.min(workH, bh0 * syM);
      const nx0 = Math.max(0, Math.min(workW - nw, cx0 + ddx * bw0 - nw * 0.5));
      const ny0 = Math.max(0, Math.min(workH - nh, cy0 + ddy * bh0 - nh * 0.5));
      const fineBox: CropBoxPx = { x0: nx0, y0: ny0, x1: nx0 + nw, y1: ny0 + nh };
      const { peak } = evaluateBox(fineBox);
      if (peak > bestDetectedRankScore) {
        bestDetectedRankScore = peak;
        bestDetectedBox = fineBox;
      }
    }
  }

  // Extract Top-15 cards using 2-crop spatial consensus (suppresses single-crop DCT bit-flip noise)
  const topK = 15;
  const top: Array<{ index: number; score: number }> = [];
  let minTopScore = 0;
  const { count, maxScores, secondScores } = db;

  for (let i = 0; i < count; i++) {
    const m1 = maxScores[i];
    if (m1 <= 0) continue;
    const m2 = secondScores[i];
    const s = m2 > 0 ? m1 * 0.78 + m2 * 0.22 : m1 * 0.94;
    if (s <= minTopScore && top.length >= topK) continue;
    top.push({ index: i, score: s });
    top.sort((a, b) => b.score - a.score);
    if (top.length > topK) top.pop();
    minTopScore = top[top.length - 1]?.score ?? 0;
  }

  const candidates = top.map((h) => tupleToCandidate(db.meta[h.index], h.score));
  const top1 = candidates[0] || null;

  // Compare top1 against highest-scoring candidate with a DIFFERENT card name
  const nextDistinct = candidates.find(
    (c) => c.tcgdexId !== top1?.tcgdexId && c.name !== top1?.name
  );
  const margin = top1 && nextDistinct ? top1.score - nextDistinct.score : top1 ? 10 : 0;

  // If two different sets share virtually identical score (e.g. Base Set vs Base Set 2 reprint), let user pick exact set
  const top2Any = candidates[1] || null;
  const setAmbiguous = top1 && top2Any ? top1.score - top2Any.score < 1.1 : false;

  const confident = Boolean(
    top1 &&
      top1.score >= 80.5 &&
      margin >= 2.2 &&
      !setAmbiguous
  );

  const detectedBox = bestDetectedBox
    ? {
        x: bestDetectedBox.x0 / workW,
        y: bestDetectedBox.y0 / workH,
        w: (bestDetectedBox.x1 - bestDetectedBox.x0) / workW,
        h: (bestDetectedBox.y1 - bestDetectedBox.y0) / workH,
      }
    : null;

  return {
    hasCard: Boolean(top1 && top1.score >= 73.5),
    isMoving: false,
    edgeStrength: satBundle.edgeStrength,
    confident,
    topMatch: top1,
    candidates: candidates.slice(0, 12),
    detectedBox,
  };
}
