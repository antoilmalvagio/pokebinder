import { createWorker } from 'tesseract.js';

export interface LocalOcrResult {
  guessedName: string;
  guessedNumber: string;
  rawTopText: string;
  rawBottomText: string;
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

function cropRegionToCanvas(
  img: HTMLImageElement,
  xRatio: number,
  yRatio: number,
  wRatio: number,
  hRatio: number
): HTMLCanvasElement {
  const sx = Math.floor(img.naturalWidth * xRatio);
  const sy = Math.floor(img.naturalHeight * yRatio);
  const sw = Math.max(1, Math.floor(img.naturalWidth * wRatio));
  const sh = Math.max(1, Math.floor(img.naturalHeight * hRatio));

  const scale = Math.min(2, Math.max(1, 900 / sw));
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(sw * scale);
  canvas.height = Math.floor(sh * scale);

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.filter = 'contrast(1.35) grayscale(1)';
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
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
  'VSTAR',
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
  // Match standard Pokémon collector numbers like 154/172, 004/102, TG05/TG30, SV049/SV122
  const slashMatch = raw.match(/\b([A-Za-z]{0,3}\d{1,3}[A-Za-z]?)\s*[/|\\]\s*[A-Za-z]{0,3}\d{2,3}\b/);
  if (slashMatch) {
    return slashMatch[1].toUpperCase();
  }
  const promoMatch = raw.match(/\b((?:SWSH|SVP|SM|XY|BW)\d{2,3})\b/i);
  if (promoMatch) {
    return promoMatch[1].toUpperCase();
  }
  return '';
}

export async function runLocalCardOcr(
  file: File,
  onProgress?: (pct: number) => void
): Promise<LocalOcrResult> {
  const img = await loadImageFromFile(file);

  // Pokémon card layout: name sits in top 20%, collector number sits in bottom 18%
  const topCanvas = cropRegionToCanvas(img, 0.04, 0.02, 0.92, 0.22);
  const bottomCanvas = cropRegionToCanvas(img, 0.02, 0.80, 0.96, 0.19);

  const worker = await createWorker('eng+ita', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(Math.round(m.progress * 100));
      }
    },
  });

  try {
    const topRes = await worker.recognize(topCanvas);
    const bottomRes = await worker.recognize(bottomCanvas);
    const rawTopText = topRes.data.text || '';
    const rawBottomText = bottomRes.data.text || '';

    return {
      guessedName: extractCardName(rawTopText),
      guessedNumber: extractCardNumber(rawBottomText),
      rawTopText,
      rawBottomText,
    };
  } finally {
    await worker.terminate();
  }
}
