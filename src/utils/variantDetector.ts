import type { CardVariant } from '../types';
import { isExEnergyFoilSet, isExStampedEraSet } from './format';

export interface VariantDetectionHint {
  suggestedVariant: CardVariant;
  autoDetected: boolean;
  reason: string;
}

/**
 * Returns ONLY the variants actually printed for a specific TCGdex card.
 * Falls back to ['normal', 'holo', 'reverse'] if TCGdex lacks variant metadata.
 */
export function getAvailableVariants(
  variantsMap?: Record<string, boolean> | null
): CardVariant[] {
  if (!variantsMap || Object.keys(variantsMap).length === 0) {
    return ['normal', 'holo', 'reverse', 'firstEdition'];
  }

  const list: CardVariant[] = [];
  if (variantsMap.normal) list.push('normal');
  if (variantsMap.holo) list.push('holo');
  if (variantsMap.reverse) list.push('reverse');
  if (variantsMap.firstEdition) list.push('firstEdition');

  // Some cards only flag `wPromo: true` with all others false
  if (list.length === 0) {
    return ['holo', 'normal'];
  }
  return list;
}

/**
 * Generates an era-accurate, plain-Italian collector tip tailored to the exact set & printed variants.
 */
export function getContextualVariantTip(
  setId: string | undefined,
  setName: string | undefined,
  tcgdexId: string | undefined,
  available: CardVariant[]
): string {
  const rawId = (setId || tcgdexId?.split('-')[0] || '').toLowerCase();

  if (available.length === 1) {
    const only = available[0];
    const name =
      only === 'holo'
        ? 'Olografica (Holo)'
        : only === 'normal'
          ? 'Normale'
          : only === 'reverse'
            ? 'Reverse Holo'
            : '1ª Edizione';
    return `Questa carta esiste solo in versione ${name} (già selezionata automaticamente).`;
  }

  // 1) Era EX "Stamped" (2004–2007: EX Team Rocket Returns -> EX Power Keepers, ex7..ex16)
  if (isExStampedEraSet(setId, tcgdexId) && available.includes('reverse')) {
    const labelSet = setName || 'della serie';
    return `Come distinguerla (${labelSet}): guarda nell’angolo in basso a destra dentro il disegno. Se c’è stampato il logo "${labelSet}" (e sulle Rare anche il nome del Pokémon dorato), è la Reverse; senza scritta nel disegno è la versione standard.`;
  }

  // 1b) Era EX 2004 Energy-Foil Reverse (EX Leggende Nascoste ex5 & EX RossoFuoco/VerdeFoglia ex6)
  if (isExEnergyFoilSet(setId, tcgdexId) && available.includes('reverse')) {
    return `Come distinguerla (${setName || 'Era EX 2004'}): inclina la carta guardando DENTRO il riquadro del disegno. Se compaiono grandi simboli Energia olografici (Erba, Fuoco, Acqua, Lotta…) sovrapposti all’illustrazione, è la Reverse Holo!`;
  }

  // 2) Vintage WotC 1st Edition era (Base, Jungle, Fossil, Team Rocket, Gym, Neo)
  if (available.includes('firstEdition')) {
    return `Come distinguerla: guarda subito sotto l’angolo inferiore sinistro del riquadro del disegno. Se c’è il bollino nero "EDITION 1", scegli 1ª Edizione; altrimenti scegli la versione standard.`;
  }

  // 3) Modern Scarlet & Violet / recent Sword & Shield (sv*, me*, swsh9..swsh12)
  if (
    (/^(?:sv|me)/.test(rawId) || /^swsh(?:9|10|11|12)/.test(rawId)) &&
    available.includes('reverse')
  ) {
    const stdName = available.includes('holo') && !available.includes('normal') ? 'Holo' : 'Normale';
    return `Trucco rapido: guarda il rettangolino col codice set in basso a sinistra. Nero con lettere bianche = ${stdName}; Bianco con lettere nere (e corpo carta lucido) = Reverse Holo.`;
  }

  // 4) Classic & mid-era sets (EX Rubino/Zaffiro, Diamante & Perla, HGSS, Nero & Bianco, XY, Sole & Luna)
  if (available.includes('reverse')) {
    if (available.includes('holo') && !available.includes('normal')) {
      return `Come distinguerla: inclinala sotto la luce. Se brilla solo dentro il riquadro del disegno è Holo; se brilla tutta la parte colorata sotto (zona mosse) è Reverse Holo.`;
    }
    return `Come distinguerla: inclinala sotto la luce. Se è tutta in cartoncino opaco è Normale; se brilla la parte colorata attorno/sotto al disegno (zona mosse) è Reverse Holo.`;
  }

  return `Inclina la carta sotto la luce: se il riquadro dell’illustrazione riflette la luce è Olografica (Holo), se resta opaco è Normale.`;
}

function loadImg(src: string, cors: boolean): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function sampleImageRgba(img: HTMLImageElement, W: number, H: number): Uint8ClampedArray | null {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, W, H);
  return ctx.getImageData(0, 0, W, H).data;
}

function regionStats(
  rgba: Uint8ClampedArray,
  W: number,
  H: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
) {
  const sx0 = Math.max(0, Math.floor(x0 * W));
  const sx1 = Math.min(W, Math.ceil(x1 * W));
  const sy0 = Math.max(0, Math.floor(y0 * H));
  const sy1 = Math.min(H, Math.ceil(y1 * H));

  let lumaSum = 0;
  let goldRatioSum = 0;
  let chromaVarSum = 0;
  let edgeSum = 0;
  let n = 0;

  const rgValues: number[] = [];
  const byValues: number[] = [];

  for (let y = sy0; y < sy1; y++) {
    for (let x = sx0; x < sx1; x++) {
      const idx = (y * W + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      lumaSum += l;

      // Warm metallic gold signature: high R & G, markedly lower B, moderate-to-high luminance
      if (l > 75 && r > b + 28 && g > b + 16) {
        goldRatioSum += 1;
      }

      rgValues.push(r - g);
      byValues.push(b - 0.5 * (r + g));

      if (x + 1 < sx1) {
        const idxR = (y * W + x + 1) * 4;
        const lr = 0.299 * rgba[idxR] + 0.587 * rgba[idxR + 1] + 0.114 * rgba[idxR + 2];
        edgeSum += Math.abs(l - lr);
      }
      n++;
    }
  }

  if (n === 0) return { meanLuma: 0, goldFraction: 0, chromaStd: 0, meanEdge: 0 };

  const meanRg = rgValues.reduce((a, b) => a + b, 0) / n;
  const meanBy = byValues.reduce((a, b) => a + b, 0) / n;
  for (let i = 0; i < n; i++) {
    chromaVarSum += (rgValues[i] - meanRg) ** 2 + (byValues[i] - meanBy) ** 2;
  }

  return {
    meanLuma: lumaSum / n,
    goldFraction: goldRatioSum / n,
    chromaStd: Math.sqrt(chromaVarSum / n),
    meanEdge: edgeSum / n,
  };
}

/**
 * Compares the user's captured card frame against the official non-reverse TCGdex scan
 * to detect visual cues of Reverse Holo / EX-era Stamped Gold-Name Reverse.
 *
 * Conservative by design: only switches away from the default variant when a strong,
 * distinctive visual cue is measured on the captured photo.
 */
export async function detectVariantVisually(
  capturedUrl: string,
  officialUrl: string,
  setId: string | undefined,
  tcgdexId: string | undefined,
  available: CardVariant[]
): Promise<VariantDetectionHint> {
  const defaultVar: CardVariant = available.includes('holo')
    ? 'holo'
    : available[0] || 'normal';

  if (available.length <= 1 || !capturedUrl || !officialUrl) {
    return { suggestedVariant: defaultVar, autoDetected: available.length === 1, reason: '' };
  }

  try {
    const [capImg, offImg] = await Promise.all([
      loadImg(capturedUrl, false),
      loadImg(officialUrl, true),
    ]);

    const W = 160;
    const H = 224;
    const cap = sampleImageRgba(capImg, W, H);
    const off = sampleImageRgba(offImg, W, H);
    if (!cap || !off) {
      return { suggestedVariant: defaultVar, autoDetected: false, reason: '' };
    }

    const rawId = (setId || tcgdexId?.split('-')[0] || '').toLowerCase();

    // 1) EX-Era Stamped Reverse Check (ex7..ex16):
    //    Check bottom-right artwork stamp zone (x:54..89%, y:42..53%) extra edge density vs official unstamped scan,
    //    plus gold foil pixels in top name zone (x:16..58%, y:4.5..9.5%).
    if (isExStampedEraSet(setId, tcgdexId) && available.includes('reverse')) {
      const capStamp = regionStats(cap, W, H, 0.54, 0.42, 0.89, 0.53);
      const offStamp = regionStats(off, W, H, 0.54, 0.42, 0.89, 0.53);
      const capArtMid = regionStats(cap, W, H, 0.16, 0.20, 0.52, 0.40);
      const offArtMid = regionStats(off, W, H, 0.16, 0.20, 0.52, 0.40);

      // Normalize edge ratio by overall camera sharpness (mid-artwork edge ratio)
      const sharpnessRatio = Math.max(0.5, capArtMid.meanEdge / Math.max(1, offArtMid.meanEdge));
      const normalizedStampEdgeGain =
        capStamp.meanEdge / Math.max(1, offStamp.meanEdge * sharpnessRatio);

      const capName = regionStats(cap, W, H, 0.16, 0.045, 0.58, 0.098);
      const offName = regionStats(off, W, H, 0.16, 0.045, 0.58, 0.098);
      const goldNameGain = capName.goldFraction - offName.goldFraction;

      if (normalizedStampEdgeGain >= 1.38 || goldNameGain >= 0.14) {
        return {
          suggestedVariant: 'reverse',
          autoDetected: true,
          reason: 'Rilevato timbro serie / scritta dorata nell’inquadratura',
        };
      }
    }

    // 2) Modern Scarlet & Violet / late SWSH White Set-Code Box + Foil Lower Body Check
    if (
      (/^(?:sv|me)/.test(rawId) || /^swsh(?:9|10|11|12)/.test(rawId)) &&
      available.includes('reverse')
    ) {
      const capBadge = regionStats(cap, W, H, 0.055, 0.918, 0.155, 0.962);
      const offBadge = regionStats(off, W, H, 0.055, 0.918, 0.155, 0.962);
      const capBody = regionStats(cap, W, H, 0.12, 0.58, 0.88, 0.84);
      const offBody = regionStats(off, W, H, 0.12, 0.58, 0.88, 0.84);

      // White Reverse badge has significantly higher luma than the black standard badge
      const badgeBrighter = capBadge.meanLuma - offBadge.meanLuma > 34;
      // Rainbow holographic diffraction in lower body raises chroma spread vs flat printed ink
      const bodyIridescent = capBody.chromaStd > offBody.chromaStd * 1.32;

      if (badgeBrighter || bodyIridescent) {
        return {
          suggestedVariant: 'reverse',
          autoDetected: true,
          reason: badgeBrighter
            ? 'Rilevato bollino set chiaro tipico delle Reverse'
            : 'Rilevato riflesso olografico sul corpo della carta',
        };
      }
    }

    // 3) General Reverse Holo Lower-Body Foil Iridescence Check (DP / BW / XY / SM / early SWSH)
    if (available.includes('reverse')) {
      const capBody = regionStats(cap, W, H, 0.12, 0.58, 0.88, 0.84);
      const offBody = regionStats(off, W, H, 0.12, 0.58, 0.88, 0.84);
      if (capBody.chromaStd > offBody.chromaStd * 1.38 && capBody.chromaStd - offBody.chromaStd > 9) {
        return {
          suggestedVariant: 'reverse',
          autoDetected: true,
          reason: 'Rilevato riflesso foil sulla parte inferiore della carta',
        };
      }
    }
  } catch {
    // Ignore CORS or decoding errors and keep safe default
  }

  return { suggestedVariant: defaultVar, autoDetected: false, reason: '' };
}
