import { createWorker, PSM, type Worker } from 'tesseract.js';

export interface LocalOcrResult {
  guessedName: string;
  guessedNumber: string;
  rawTopText: string;
  rawBottomText: string;
}

// Keep a single warm Tesseract worker alive across scans for PullVue-like speed
let sharedWorkerPromise: Promise<Worker> | null = null;

async function getWarmWorker(): Promise<Worker> {
  if (!sharedWorkerPromise) {
    sharedWorkerPromise = createWorker('eng+ita', 1);
  }
  try {
    return await sharedWorkerPromise;
  } catch (err) {
    sharedWorkerPromise = null;
    throw err;
  }
}

export function prewarmOcrWorker(): void {
  getWarmWorker().catch(() => undefined);
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function cropAndEnhance(
  img: HTMLImageElement,
  xRatio: number,
  yRatio: number,
  wRatio: number,
  hRatio: number,
  threshold = false
): HTMLCanvasElement {
  const sx = Math.floor(img.naturalWidth * xRatio);
  const sy = Math.floor(img.naturalHeight * yRatio);
  const sw = Math.max(1, Math.floor(img.naturalWidth * wRatio));
  const sh = Math.max(1, Math.floor(img.naturalHeight * hRatio));

  const scale = Math.min(2.4, Math.max(1.2, 900 / sw));
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(sw * scale);
  canvas.height = Math.floor(sh * scale);

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imageData.data;

    // Enhance luminance contrast for sharper dark-on-light & holo text legibility
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      sum += lum;
    }
    const avgLum = sum / (d.length / 4);

    for (let i = 0; i < d.length; i += 4) {
      let lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      // Boost contrast around midpoint
      lum = (lum - avgLum) * 1.65 + 128;
      if (threshold) {
        lum = lum > 118 ? 255 : 0;
      } else {
        lum = Math.max(0, Math.min(255, lum));
      }
      d[i] = lum;
      d[i + 1] = lum;
      d[i + 2] = lum;
    }
    ctx.putImageData(imageData, 0, 0);
  }
  return canvas;
}

const NOISE_WORDS = new Set([
  'BASE',
  'BASIC',
  'STAGE',
  'FASE',
  'EVOLVE',
  'EVOLUZIONE',
  'ALLENATORE',
  'TRAINER',
  'ITEM',
  'STRUMENTO',
  'SUPPORTER',
  'AIUTO',
  'STADIO',
  'STADIUM',
  'ENERGIA',
  'ENERGY',
  'PS',
  'HP',
  'PV',
  'LVL',
  'LV',
  'NO',
  'POKEMON',
]);

function extractCardName(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\b(?:PS|HP|PV)\s*\d+\b/gi, '')
        .replace(/\b\d{2,3}\s*(?:PS|HP|PV)\b/gi, '')
        .replace(/[^a-zA-ZÀ-ÿ0-9'’\-\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((line) => line.length >= 3);

  for (const line of lines) {
    const tokens = line
      .split(' ')
      .filter((tok) => tok.length >= 2 && !NOISE_WORDS.has(tok.toUpperCase()) && !/^\d+$/.test(tok));
    if (tokens.length > 0) {
      return tokens.slice(0, 3).join(' ');
    }
  }
  return '';
}

function extractCardNumber(raw: string): string {
  // Normalize common OCR mistakes around slash (e.g., "154l172", "154|172", "O04/102")
  const cleaned = raw
    .replace(/[|!\\]/g, '/')
    .replace(/\bO(?=\d{1,2}\/)/g, '0');

  const slashMatch = cleaned.match(/\b([A-Za-z]{0,3}\d{1,3}[A-Za-z]?)\s*\/\s*[A-Za-z]{0,3}\d{2,3}\b/);
  if (slashMatch) {
    return slashMatch[1].toUpperCase();
  }
  const promoMatch = cleaned.match(/\b((?:SWSH|SVP|SM|XY|BW|TG|GG)\d{2,3})\b/i);
  if (promoMatch) {
    return promoMatch[1].toUpperCase();
  }
  return '';
}

/**
 * 3-Zone Pokémon Card OCR tailored to framed 5:7 cards:
 * 1) Top name strip (excludes right-side HP & far-left stage icon)
 * 2) Bottom-left collector number (modern SV / SWSH sets)
 * 3) Bottom-right collector number (vintage / XY / SM / Base sets)
 */
export async function runLocalCardOcr(
  file: File,
  onStatus?: (msg: string) => void
): Promise<LocalOcrResult> {
  onStatus?.('Preparazione motore OCR locale...');
  const [img, worker] = await Promise.all([loadImageFromFile(file), getWarmWorker()]);

  const topCanvas = cropAndEnhance(img, 0.07, 0.02, 0.68, 0.16, false);
  const bottomLeftCanvas = cropAndEnhance(img, 0.02, 0.85, 0.46, 0.14, true);
  const bottomRightCanvas = cropAndEnhance(img, 0.52, 0.85, 0.46, 0.14, true);

  onStatus?.('Lettura nome della carta...');
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
  const topRes = await worker.recognize(topCanvas);
  const rawTopText = topRes.data.text || '';

  onStatus?.('Lettura numero edizione...');
  const blRes = await worker.recognize(bottomLeftCanvas);
  let rawBottomText = blRes.data.text || '';
  let guessedNumber = extractCardNumber(rawBottomText);

  if (!guessedNumber) {
    const brRes = await worker.recognize(bottomRightCanvas);
    const brText = brRes.data.text || '';
    rawBottomText = `${rawBottomText}\n${brText}`.trim();
    guessedNumber = extractCardNumber(brText);
  }

  return {
    guessedName: extractCardName(rawTopText),
    guessedNumber,
    rawTopText,
    rawBottomText,
  };
}
