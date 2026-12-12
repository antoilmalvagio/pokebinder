const TCGDEX_BASE = 'https://api.tcgdex.net/v2';

// Simple in-memory cache for card details (10 min TTL)
const detailCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

async function fetchJson(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeImageUrl(imageBase, quality = 'high') {
  if (!imageBase || typeof imageBase !== 'string') return '';
  if (imageBase.endsWith('.webp') || imageBase.endsWith('.png') || imageBase.endsWith('.jpg')) {
    return imageBase;
  }
  return `${imageBase}/${quality}.webp`;
}

function positiveNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function pickRobustCardmarketEur(trend, avg, avg7, avg30, low, tcgUsdRef) {
  const avgs = [avg, avg7, avg30].filter((x) => x !== null && x > 0).sort((a, b) => a - b);
  const medianAvg =
    avgs.length === 0
      ? null
      : avgs.length % 2 === 1
        ? avgs[Math.floor(avgs.length / 2)]
        : 0.5 * (avgs[avgs.length / 2 - 1] + avgs[avgs.length / 2]);

  if (trend !== null && trend > 0) {
    const absurdlyLowVsLow = low !== null && low >= 0.5 && trend < low * 0.45;
    const absurdlyLowVsAvg = medianAvg !== null && medianAvg >= 1.0 && trend < medianAvg * 0.22;
    const absurdlyLowVsTcg = tcgUsdRef !== null && tcgUsdRef >= 5.0 && trend < tcgUsdRef * 0.05;
    const absurdlyHighSpike =
      medianAvg !== null &&
      medianAvg >= 5.0 &&
      trend > medianAvg * 4.5 &&
      (tcgUsdRef === null || trend > tcgUsdRef * 3.0);

    if (!absurdlyLowVsLow && !absurdlyLowVsAvg && !absurdlyLowVsTcg && !absurdlyHighSpike) {
      return trend;
    }
  }

  if (medianAvg !== null && medianAvg > 0) {
    if (tcgUsdRef !== null && tcgUsdRef >= 10 && medianAvg < 0.15) {
      return Number((tcgUsdRef * 0.92).toFixed(2));
    }
    return Number(medianAvg.toFixed(2));
  }

  if (low !== null && low > 0) {
    if (tcgUsdRef !== null && tcgUsdRef >= 10 && low < 0.15) {
      return Number((tcgUsdRef * 0.92).toFixed(2));
    }
    return low;
  }

  return trend;
}

export function computeCardPrices(pricing, variant = 'normal') {
  const cm = pricing?.cardmarket || null;
  const tcgp = pricing?.tcgplayer || null;

  let usd = null;
  if (tcgp) {
    const variantKeys =
      variant === 'firstEdition'
        ? ['1st-edition-holofoil', '1st-edition', 'holofoil', 'normal']
        : variant === 'reverse'
          ? ['reverse-holofoil', 'holofoil', 'normal']
          : variant === 'holo'
            ? ['holofoil', 'reverse-holofoil', 'normal']
            : ['normal', 'holofoil', 'reverse-holofoil'];

    for (const key of variantKeys) {
      const bucket = tcgp[key];
      if (bucket && (bucket.marketPrice || bucket.midPrice || bucket.lowPrice)) {
        usd = bucket.marketPrice || bucket.midPrice || bucket.lowPrice;
        break;
      }
    }
    if (!usd) {
      for (const val of Object.values(tcgp)) {
        if (val && typeof val === 'object' && (val.marketPrice || val.midPrice)) {
          usd = val.marketPrice || val.midPrice;
          break;
        }
      }
    }
  }

  let eur = null;
  if (cm) {
    const trendHolo = positiveNum(cm['trend-holo'] ?? cm.trendHolo);
    const avgHolo = positiveNum(cm['avg-holo'] ?? cm.avgHolo);
    const avg7Holo = positiveNum(cm['avg7-holo'] ?? cm.avg7Holo);
    const avg30Holo = positiveNum(cm['avg30-holo'] ?? cm.avg30Holo);
    const lowHolo = positiveNum(cm['low-holo'] ?? cm.lowHolo);

    const baseEur = pickRobustCardmarketEur(
      positiveNum(cm.trend),
      positiveNum(cm.avg),
      positiveNum(cm.avg7),
      positiveNum(cm.avg30),
      positiveNum(cm.low),
      usd
    );
    const reverseEur = pickRobustCardmarketEur(
      trendHolo,
      avgHolo,
      avg7Holo,
      avg30Holo,
      lowHolo,
      positiveNum(tcgp?.['reverse-holofoil']?.marketPrice)
    );

    if (variant === 'reverse') {
      eur = reverseEur;
    }
    if (!eur || eur <= 0) {
      eur = baseEur || reverseEur || null;
    }
  }

  // Cross-estimate if only one marketplace has a price
  if ((!eur || eur <= 0) && usd && usd > 0) {
    eur = Number((usd * 0.92).toFixed(2));
  }
  if ((!usd || usd <= 0) && eur && eur > 0) {
    usd = Number((eur * 1.09).toFixed(2));
  }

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

export function formatCardSummary(raw, lang = 'it') {
  const pricing = computeCardPrices(raw.pricing, raw.variants?.holo && !raw.variants?.normal ? 'holo' : 'normal');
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

export async function getCardDetail(tcgdexId, lang = 'it') {
  const safeLang = ['it', 'en', 'ja', 'fr', 'de', 'es'].includes(lang) ? lang : 'it';
  const cacheKey = `${safeLang}:${tcgdexId}`;
  const cached = detailCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  let raw = await fetchJson(`${TCGDEX_BASE}/${safeLang}/cards/${encodeURIComponent(tcgdexId)}`);
  let resolvedLang = safeLang;

  // Fallback to English if not localized in requested language
  if (!raw && safeLang !== 'en') {
    raw = await fetchJson(`${TCGDEX_BASE}/en/cards/${encodeURIComponent(tcgdexId)}`);
    resolvedLang = 'en';
  }
  if (!raw) return null;

  // If requested language lacks pricing, enrich pricing from English entry
  if (!raw.pricing && resolvedLang !== 'en') {
    const enRaw = await fetchJson(`${TCGDEX_BASE}/en/cards/${encodeURIComponent(tcgdexId)}`);
    if (enRaw?.pricing) raw.pricing = enRaw.pricing;
    if (!raw.image && enRaw?.image) raw.image = enRaw.image;
  }

  const formatted = formatCardSummary(raw, resolvedLang);
  detailCache.set(cacheKey, { ts: Date.now(), data: formatted });
  return formatted;
}

function normalizeLocalId(val) {
  if (!val) return '';
  const str = String(val).trim();
  const slashPart = str.split('/')[0].trim();
  return slashPart.replace(/^#/, '').replace(/^0+(?=\d)/, '').toLowerCase();
}

export async function searchCards({ query = '', localId = '', setName = '', lang = 'it', limit = 12 }) {
  const safeLang = ['it', 'en', 'ja', 'fr', 'de', 'es'].includes(lang) ? lang : 'it';
  const cleanQuery = String(query || '').trim();
  const cleanLocalId = normalizeLocalId(localId);

  // Extract inline card number like "Charizard 154/172" or "Pikachu 173"
  let inferredName = cleanQuery;
  let inferredNum = cleanLocalId;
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

  const buildUrl = (l, nameParam, idParam) => {
    const params = new URLSearchParams();
    if (nameParam) params.set('name', nameParam);
    if (idParam) params.set('localId', idParam);
    return `${TCGDEX_BASE}/${l}/cards?${params.toString()}`;
  };

  let candidates = [];
  let usedLang = safeLang;

  // Try query with name + localId first if both exist
  if (inferredName && inferredNum) {
    candidates = (await fetchJson(buildUrl(safeLang, inferredName, inferredNum))) || [];
    // Also try padded 3-digit localId (e.g. "004" vs "4")
    if (candidates.length === 0 && /^\d+$/.test(inferredNum)) {
      const padded = inferredNum.padStart(3, '0');
      candidates = (await fetchJson(buildUrl(safeLang, inferredName, padded))) || [];
    }
  }

  // Try by name only
  if (candidates.length === 0 && inferredName) {
    candidates = (await fetchJson(buildUrl(safeLang, inferredName, ''))) || [];
  }

  // Try by localId only
  if (candidates.length === 0 && inferredNum) {
    candidates = (await fetchJson(buildUrl(safeLang, '', inferredNum))) || [];
    if (candidates.length === 0 && /^\d+$/.test(inferredNum)) {
      candidates = (await fetchJson(buildUrl(safeLang, '', inferredNum.padStart(3, '0')))) || [];
    }
  }

  // Fallback to English if Italian yielded nothing
  if (candidates.length === 0 && safeLang !== 'en') {
    usedLang = 'en';
    if (inferredName && inferredNum) {
      candidates = (await fetchJson(buildUrl('en', inferredName, inferredNum))) || [];
    }
    if (candidates.length === 0 && inferredName) {
      candidates = (await fetchJson(buildUrl('en', inferredName, ''))) || [];
    }
    if (candidates.length === 0 && inferredNum) {
      candidates = (await fetchJson(buildUrl('en', '', inferredNum))) || [];
    }
  }

  if (!Array.isArray(candidates) || candidates.length === 0) {
    return [];
  }

  // Score & prioritize candidates (exact localId match + image presence + newer/popular cards)
  const scored = candidates
    .filter((c) => c && c.id)
    .map((c) => {
      let score = 0;
      const cNum = normalizeLocalId(c.localId);
      if (inferredNum && cNum === inferredNum) score += 100;
      if (inferredName && c.name?.toLowerCase() === inferredName.toLowerCase()) score += 40;
      if (inferredName && c.name?.toLowerCase().startsWith(inferredName.toLowerCase())) score += 20;
      if (c.image) score += 15;
      return { card: c, score };
    })
    .sort((a, b) => b.score - a.score);

  // Take top slice to hydrate full details & pricing in parallel
  const slice = scored.slice(0, Math.min(limit, 14)).map((s) => s.card);
  const detailed = await Promise.all(slice.map((c) => getCardDetail(c.id, usedLang)));

  const cleanSet = String(setName || '').trim().toLowerCase();
  return detailed
    .filter(Boolean)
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

export async function getStarterDemoCards(lang = 'it') {
  const demoIds = ['swsh9-154', 'swsh7-215', 'sv03.5-173', 'swsh12-186'];
  const cards = await Promise.all(demoIds.map((id) => getCardDetail(id, lang)));
  return cards.filter(Boolean);
}
