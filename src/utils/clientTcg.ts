import type {
  CardLanguage,
  CardPricing,
  CardVariant,
  RecognitionResponse,
  TcgSearchResult,
} from '../types';

const TCGDEX_BASE = 'https://api.tcgdex.net/v2';
const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

const detailCache = new Map<string, { ts: number; data: TcgSearchResult }>();
const CACHE_TTL_MS = 10 * 60 * 1000;

async function fetchJson<T>(url: string, timeoutMs = 10000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeImageUrl(imageBase: unknown, quality = 'high'): string {
  if (!imageBase || typeof imageBase !== 'string') return '';
  if (/\.(webp|png|jpe?g)$/i.test(imageBase)) return imageBase;
  return `${imageBase}/${quality}.webp`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function computeClientPrices(pricing: any, variant: CardVariant = 'normal'): CardPricing {
  const cm = pricing?.cardmarket || null;
  const tcgp = pricing?.tcgplayer || null;

  let usd: number | null = null;
  if (tcgp) {
    const keys =
      variant === 'firstEdition'
        ? ['1st-edition-holofoil', '1st-edition', 'holofoil', 'normal']
        : variant === 'reverse'
          ? ['reverse-holofoil', 'holofoil', 'normal']
          : variant === 'holo'
            ? ['holofoil', 'reverse-holofoil', 'normal']
            : ['normal', 'holofoil', 'reverse-holofoil'];
    for (const k of keys) {
      const b = tcgp[k];
      if (b && (b.marketPrice || b.midPrice || b.lowPrice)) {
        usd = b.marketPrice || b.midPrice || b.lowPrice;
        break;
      }
    }
    if (!usd) {
      for (const val of Object.values(tcgp) as Array<{ marketPrice?: number; midPrice?: number }>) {
        if (val && typeof val === 'object' && (val.marketPrice || val.midPrice)) {
          usd = val.marketPrice || val.midPrice || null;
          break;
        }
      }
    }
  }

  let eur: number | null = null;
  if (cm) {
    const trendHolo = cm['trend-holo'] ?? cm.trendHolo ?? null;
    const avgHolo = cm['avg-holo'] ?? cm.avgHolo ?? null;
    const avg7Holo = cm['avg7-holo'] ?? null;
    const avg30Holo = cm['avg30-holo'] ?? null;
    const lowHolo = cm['low-holo'] ?? cm.lowHolo ?? null;
    const baseEur = cm.trend || cm.avg || cm.avg7 || cm.avg30 || cm.low || null;

    if (variant === 'firstEdition') {
      // Cardmarket export lacks a dedicated 1st Edition column: use real TCGplayer 1st Ed quote when available
      const firstEdUsd =
        tcgp?.['1st-edition-holofoil']?.marketPrice ||
        tcgp?.['1st-edition']?.marketPrice ||
        tcgp?.['1st-edition-holofoil']?.midPrice ||
        tcgp?.['1st-edition']?.midPrice ||
        null;
      eur = firstEdUsd ? Number((firstEdUsd * 0.92).toFixed(2)) : baseEur;
    } else if (variant === 'reverse') {
      // Cardmarket's `-holo` columns store Reverse Holo / EX-era Stamped Gold-Name Reverse quotes
      eur = trendHolo || avgHolo || avg7Holo || avg30Holo || lowHolo || null;
      if ((!eur || eur <= 0) && tcgp?.['reverse-holofoil']?.marketPrice) {
        eur = Number((tcgp['reverse-holofoil'].marketPrice * 0.92).toFixed(2));
      }
    } else if (variant === 'normal') {
      // If card has both Normal and Holo prints with distinct TCGplayer prices, scale proportionally
      const normUsd = tcgp?.normal?.marketPrice || null;
      const holoUsd = tcgp?.holofoil?.marketPrice || null;
      if (baseEur && normUsd && holoUsd && holoUsd > 0 && normUsd < holoUsd * 0.85) {
        eur = Number((baseEur * (normUsd / holoUsd)).toFixed(2));
      } else {
        eur = baseEur;
      }
    } else {
      // Standard Holo / Ultra Rare
      eur = baseEur;
    }

    if (!eur || eur <= 0) {
      eur = baseEur || trendHolo || avgHolo || null;
    }
  }

  if ((!eur || eur <= 0) && usd && usd > 0) eur = Number((usd * 0.92).toFixed(2));
  if ((!usd || usd <= 0) && eur && eur > 0) usd = Number((eur * 1.09).toFixed(2));

  return {
    eur: eur && eur > 0 ? Number(Number(eur).toFixed(2)) : null,
    usd: usd && usd > 0 ? Number(Number(usd).toFixed(2)) : null,
    cardmarket: cm
      ? {
          updated: cm.updated || null,
          trend: cm.trend ?? null,
          avg: cm.avg ?? null,
          low: cm.low ?? null,
          avg1: cm.avg1 ?? null,
          avg7: cm.avg7 ?? null,
          avg30: cm.avg30 ?? null,
          trendHolo: cm['trend-holo'] ?? cm.trendHolo ?? null,
          avgHolo: cm['avg-holo'] ?? cm.avgHolo ?? null,
          lowHolo: cm['low-holo'] ?? cm.lowHolo ?? null,
        }
      : null,
    tcgplayer: tcgp || null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function formatCard(raw: any, lang: CardLanguage): TcgSearchResult {
  const pricing = computeClientPrices(
    raw.pricing,
    raw.variants?.holo && !raw.variants?.normal ? 'holo' : 'normal'
  );
  return {
    tcgdexId: raw.id,
    lang,
    localId: String(raw.localId || ''),
    name: raw.name || 'Carta Sconosciuta',
    setId: raw.set?.id || '',
    setName: raw.set?.name || 'Edizione sconosciuta',
    setTotal: raw.set?.cardCount?.official || raw.set?.cardCount?.total || null,
    setLogo: raw.set?.logo ? `${raw.set.logo}.webp` : null,
    setSymbol: raw.set?.symbol ? `${raw.set.symbol}.webp` : null,
    rarity: raw.rarity || '',
    types: Array.isArray(raw.types) ? raw.types : [],
    hp: raw.hp || null,
    illustrator: raw.illustrator || '',
    category: raw.category || 'Pokemon',
    officialImage: normalizeImageUrl(raw.image, 'high'),
    officialThumb: normalizeImageUrl(raw.image, 'low'),
    variants: raw.variants || {},
    pricing,
  };
}

export async function getClientCardDetail(
  tcgdexId: string,
  lang: CardLanguage = 'it'
): Promise<TcgSearchResult | null> {
  const key = `${lang}:${tcgdexId}`;
  const cached = detailCache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let raw = await fetchJson<any>(`${TCGDEX_BASE}/${lang}/cards/${encodeURIComponent(tcgdexId)}`);
  let resolvedLang: CardLanguage = lang;

  if (!raw && lang !== 'en') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    raw = await fetchJson<any>(`${TCGDEX_BASE}/en/cards/${encodeURIComponent(tcgdexId)}`);
    resolvedLang = 'en';
  }
  if (!raw) return null;

  if (!raw.pricing && resolvedLang !== 'en') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const enRaw = await fetchJson<any>(`${TCGDEX_BASE}/en/cards/${encodeURIComponent(tcgdexId)}`);
    if (enRaw?.pricing) raw.pricing = enRaw.pricing;
    if (!raw.image && enRaw?.image) raw.image = enRaw.image;
  }

  const formatted = formatCard(raw, resolvedLang);
  detailCache.set(key, { ts: Date.now(), data: formatted });
  return formatted;
}

function normalizeLocalId(val: string): string {
  return String(val || '')
    .trim()
    .split('/')[0]
    .trim()
    .replace(/^#/, '')
    .replace(/^0+(?=\d)/, '')
    .toLowerCase();
}

export async function searchClientTcg({
  q = '',
  localId = '',
  setName = '',
  lang = 'it' as CardLanguage,
  limit = 12,
}): Promise<TcgSearchResult[]> {
  const cleanQuery = q.trim();
  let inferredName = cleanQuery;
  let inferredNum = normalizeLocalId(localId);

  if (!inferredNum && cleanQuery) {
    const slashMatch = cleanQuery.match(/\b(\d{1,3}[a-zA-Z]?)\s*\/\s*\d{1,3}\b/);
    if (slashMatch) {
      inferredNum = normalizeLocalId(slashMatch[1]);
      inferredName = cleanQuery.replace(slashMatch[0], '').trim();
    } else {
      const trailingNum = cleanQuery.match(/\b#?(\d{1,3})$/);
      if (trailingNum && cleanQuery.replace(trailingNum[0], '').trim().length >= 2) {
        inferredNum = normalizeLocalId(trailingNum[1]);
        inferredName = cleanQuery.replace(trailingNum[0], '').trim();
      }
    }
  }

  const buildUrl = (l: string, nameParam: string, idParam: string) => {
    const params = new URLSearchParams();
    if (nameParam) params.set('name', nameParam);
    if (idParam) params.set('localId', idParam);
    return `${TCGDEX_BASE}/${l}/cards?${params.toString()}`;
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let candidates: any[] = [];
  let usedLang: CardLanguage = lang;

  // Merge Italian + English search lists so vintage 2002-2007 EX/e-Card sets (missing in TCGdex IT) are always included
  const seenIds = new Set<string>();
  const addUnique = (rows: unknown) => {
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (row && typeof row === 'object' && 'id' in row) {
        const cid = String((row as { id: string }).id);
        if (!seenIds.has(cid)) {
          seenIds.add(cid);
          candidates.push(row);
        }
      }
    }
  };

  if (inferredName && inferredNum) {
    addUnique(await fetchJson(buildUrl(lang, inferredName, inferredNum)));
    if (candidates.length === 0 && /^\d+$/.test(inferredNum)) {
      addUnique(await fetchJson(buildUrl(lang, inferredName, inferredNum.padStart(3, '0'))));
    }
    if (lang !== 'en') {
      addUnique(await fetchJson(buildUrl('en', inferredName, inferredNum)));
    }
  }
  if (candidates.length === 0 && inferredName) {
    addUnique(await fetchJson(buildUrl(lang, inferredName, '')));
    if (lang !== 'en') {
      addUnique(await fetchJson(buildUrl('en', inferredName, '')));
    }
  }
  if (candidates.length === 0 && inferredNum) {
    addUnique(await fetchJson(buildUrl(lang, '', inferredNum)));
    if (lang !== 'en') {
      addUnique(await fetchJson(buildUrl('en', '', inferredNum)));
    }
  }
  if (candidates.length > 0 && lang !== 'en') {
    usedLang = lang;
  }

  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  const lowerName = inferredName.toLowerCase();
  const scored = candidates
    .filter((c) => c && c.id)
    .map((c) => {
      let score = 0;
      const cNum = normalizeLocalId(c.localId);
      const cName = String(c.name || '').toLowerCase();
      if (inferredNum && cNum === inferredNum) score += 100;
      if (lowerName && (cName === lowerName || cName.startsWith(`${lowerName} `) || cName.startsWith(`${lowerName}-`))) {
        score += 40;
      } else if (lowerName && cName.startsWith(lowerName)) {
        score += 22;
      }
      if (c.image) score += 15;
      return { card: c, score };
    })
    .sort((a, b) => b.score - a.score);

  const slice = scored.slice(0, Math.min(limit, 24)).map((s) => s.card);
  const detailed = await Promise.all(slice.map((c) => getClientCardDetail(c.id, usedLang)));

  const cleanSet = setName.trim().toLowerCase();
  return detailed
    .filter((x): x is TcgSearchResult => Boolean(x))
    .sort((a, b) => {
      let sa = 0;
      let sb = 0;
      if (inferredNum && normalizeLocalId(a.localId) === inferredNum) sa += 100;
      if (inferredNum && normalizeLocalId(b.localId) === inferredNum) sb += 100;
      if (cleanSet && a.setName.toLowerCase().includes(cleanSet)) sa += 60;
      if (cleanSet && b.setName.toLowerCase().includes(cleanSet)) sb += 60;
      if (a.pricing.eur) sa += 10;
      if (b.pricing.eur) sb += 10;
      return sb - sa;
    })
    .slice(0, limit);
}

export async function getClientDemoCards(lang: CardLanguage = 'it'): Promise<TcgSearchResult[]> {
  const demoIds = ['swsh9-154', 'swsh7-215', 'sv03.5-173', 'swsh12-186'];
  const cards = await Promise.all(demoIds.map((id) => getClientCardDetail(id, lang)));
  return cards.filter((x): x is TcgSearchResult => Boolean(x));
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.includes(',') ? result.split(',')[1] : result);
    };
    reader.onerror = () => reject(new Error('Impossibile leggere il file immagine.'));
    reader.readAsDataURL(file);
  });
}

export async function recognizeClientWithGemini(
  file: File,
  apiKey: string,
  defaultLang: CardLanguage = 'it'
): Promise<RecognitionResponse> {
  if (!apiKey) {
    return {
      engine: 'local-ocr-fallback',
      message: 'Nessuna Gemini API Key configurata: uso OCR locale nel browser.',
    };
  }

  const base64Data = await fileToBase64(file);
  const prompt = `Sei un esperto certificatore di carte collezionabili Pokémon TCG.
Analizza la foto di questa carta Pokémon e restituisci SOLO un JSON valido con questi campi:
{
  "name": "Nome esatto della carta stampato in alto",
  "englishName": "Nome equivalente in inglese",
  "localId": "Numero carta prima della barra (es. 154 da 154/172, oppure TG05)",
  "setTotal": "Totale carte del set dopo la barra se visibile, altrimenti null",
  "setName": "Nome dell'edizione/set dedotto dal simbolo o codice",
  "language": "Una tra: it, en, ja, fr, de, es",
  "variant": "Una tra: normal, holo, reverse, firstEdition",
  "estimatedCondition": "Una tra: Mint, NM, EX, GD, LP, PL",
  "notes": "Breve nota in italiano su cosa hai riconosciuto"
}`;

  const res = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: file.type || 'image/jpeg', data: base64Data } },
          ],
        },
      ],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini Vision HTTP ${res.status}`);
  }
  const json = await res.json();
  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const extracted = JSON.parse(rawText.match(/\{[\s\S]*\}/)?.[0] || rawText);

  const detectedLang: CardLanguage = ['it', 'en', 'ja', 'fr', 'de', 'es'].includes(extracted.language)
    ? extracted.language
    : defaultLang;

  let matches = await searchClientTcg({
    q: extracted.name || extracted.englishName || '',
    localId: extracted.localId || '',
    setName: extracted.setName || '',
    lang: detectedLang,
    limit: 10,
  });

  if (matches.length === 0 && extracted.englishName && extracted.englishName !== extracted.name) {
    matches = await searchClientTcg({
      q: extracted.englishName,
      localId: extracted.localId || '',
      setName: extracted.setName || '',
      lang: 'en',
      limit: 10,
    });
  }

  return { engine: 'gemini-vision', extracted, matches };
}
