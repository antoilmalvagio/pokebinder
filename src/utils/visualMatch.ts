import type { TcgSearchResult } from '../types';

/**
 * Open-source browser-native RGB Perceptual Hash (dHash across R, G, B channels)
 * + normalized 8x8 RGB artwork color signature (inspired by 1vcian/Pokemon-TCGP-Card-Scanner
 * & em4go/PokeCard-TCG-detector).
 *
 * Compares the captured card's artwork & full-card structure directly against TCGdex
 * candidate thumbnails in HTML5 Canvas to rank visually identical editions #1.
 */

export interface VisualFingerprint {
  /** 192-bit RGB horizontal gradient hash (64 bits per channel) */
  dhashR: Uint8Array;
  dhashG: Uint8Array;
  dhashB: Uint8Array;
  /** 8x8 normalized mean-subtracted RGB color vector (192 floats) for lighting invariance */
  colorVec: Float32Array;
}

export interface RankedSearchResult extends TcgSearchResult {
  visualScore?: number; // 0..100
}

function loadImage(src: string, useCors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${src}`));
    img.src = src;
  });
}

function extractFingerprintFromImage(
  img: HTMLImageElement,
  region: { x: number; y: number; w: number; h: number }
): VisualFingerprint {
  const sx = Math.floor(img.naturalWidth * region.x);
  const sy = Math.floor(img.naturalHeight * region.y);
  const sw = Math.max(1, Math.floor(img.naturalWidth * region.w));
  const sh = Math.max(1, Math.floor(img.naturalHeight * region.h));

  // 9x8 grid -> 8 horizontal differences per row * 8 rows = 64 bits per RGB channel
  const W = 9;
  const H = 8;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      dhashR: new Uint8Array(64),
      dhashG: new Uint8Array(64),
      dhashB: new Uint8Array(64),
      colorVec: new Float32Array(192),
    };
  }

  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H).data;

  const dhashR = new Uint8Array(64);
  const dhashG = new Uint8Array(64);
  const dhashB = new Uint8Array(64);
  const colorVec = new Float32Array(64 * 3);

  let bit = 0;
  let meanR = 0;
  let meanG = 0;
  let meanB = 0;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W - 1; x++) {
      const i1 = (y * W + x) * 4;
      const i2 = (y * W + x + 1) * 4;
      dhashR[bit] = data[i1] > data[i2] ? 1 : 0;
      dhashG[bit] = data[i1 + 1] > data[i2 + 1] ? 1 : 0;
      dhashB[bit] = data[i1 + 2] > data[i2 + 2] ? 1 : 0;

      colorVec[bit * 3] = data[i1];
      colorVec[bit * 3 + 1] = data[i1 + 1];
      colorVec[bit * 3 + 2] = data[i1 + 2];

      meanR += data[i1];
      meanG += data[i1 + 1];
      meanB += data[i1 + 2];
      bit++;
    }
  }

  // Zero-mean & L2-normalize color vector to resist brightness/exposure differences
  meanR /= 64;
  meanG /= 64;
  meanB /= 64;
  let normSq = 0;
  for (let i = 0; i < 64; i++) {
    colorVec[i * 3] -= meanR;
    colorVec[i * 3 + 1] -= meanG;
    colorVec[i * 3 + 2] -= meanB;
    normSq +=
      colorVec[i * 3] ** 2 + colorVec[i * 3 + 1] ** 2 + colorVec[i * 3 + 2] ** 2;
  }
  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < colorVec.length; i++) {
    colorVec[i] /= norm;
  }

  return { dhashR, dhashG, dhashB, colorVec };
}

function compareFingerprints(a: VisualFingerprint, b: VisualFingerprint): number {
  let matchingBits = 0;
  for (let i = 0; i < 64; i++) {
    if (a.dhashR[i] === b.dhashR[i]) matchingBits++;
    if (a.dhashG[i] === b.dhashG[i]) matchingBits++;
    if (a.dhashB[i] === b.dhashB[i]) matchingBits++;
  }
  const hashSim = matchingBits / 192; // 0..1

  let dot = 0;
  for (let i = 0; i < a.colorVec.length; i++) {
    dot += a.colorVec[i] * b.colorVec[i];
  }
  // Cosine similarity mapped from [-1, 1] -> [0, 1]
  const colorSim = Math.max(0, Math.min(1, (dot + 1) / 2));

  // Weighted blend: structural RGB gradients + lighting-invariant artwork colors
  const combined = hashSim * 0.55 + colorSim * 0.45;
  return Math.round(combined * 100);
}

// Artwork + full card dual regions for stronger discrimination across reprints
const ART_REGION = { x: 0.08, y: 0.13, w: 0.84, h: 0.45 };
const FULL_REGION = { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };

const candidateFpCache = new Map<string, { art: VisualFingerprint; full: VisualFingerprint }>();

async function getCandidateFingerprints(url: string) {
  const cached = candidateFpCache.get(url);
  if (cached) return cached;
  const img = await loadImage(url, true);
  const fp = {
    art: extractFingerprintFromImage(img, ART_REGION),
    full: extractFingerprintFromImage(img, FULL_REGION),
  };
  candidateFpCache.set(url, fp);
  return fp;
}

/**
 * Ranks TCGdex candidates visually against the user's captured card image (blob/data URL).
 */
export async function rankCandidatesVisually(
  capturedImageUrl: string,
  candidates: TcgSearchResult[]
): Promise<RankedSearchResult[]> {
  if (!capturedImageUrl || candidates.length === 0) {
    return candidates;
  }

  try {
    const queryImg = await loadImage(capturedImageUrl, false);
    const queryArt = extractFingerprintFromImage(queryImg, ART_REGION);
    const queryFull = extractFingerprintFromImage(queryImg, FULL_REGION);

    const scored = await Promise.all(
      candidates.map(async (c): Promise<RankedSearchResult> => {
        const thumbUrl = c.officialThumb || c.officialImage;
        if (!thumbUrl) return { ...c, visualScore: undefined };
        try {
          const refFp = await getCandidateFingerprints(thumbUrl);
          const artScore = compareFingerprints(queryArt, refFp.art);
          const fullScore = compareFingerprints(queryFull, refFp.full);
          const visualScore = Math.round(artScore * 0.65 + fullScore * 0.35);
          return { ...c, visualScore };
        } catch {
          return { ...c, visualScore: undefined };
        }
      })
    );

    return scored.sort((a, b) => (b.visualScore ?? 0) - (a.visualScore ?? 0));
  } catch {
    return candidates;
  }
}
