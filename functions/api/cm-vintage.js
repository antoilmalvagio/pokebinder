import { CM_VINTAGE_PRODUCT_MAP } from './_cm_vintage_map.js';

const CM_PRICE_GUIDE_URL =
  'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json';
const EDGE_CACHE_TTL_SECONDS = 43200; // 12 hours (Cardmarket updates daily)

/**
 * Extracts only the ~70 mapped Cardmarket objects from the raw 15 MB price_guide_6.json text
 * via fast substring `indexOf` (avoids parsing 81,000+ unrelated products in V8).
 */
function extractMappedPricesFromRawJson(rawText) {
  const nowIso = new Date().toISOString();
  const prices = {};

  for (const [tcgdexId, productId] of Object.entries(CM_VINTAGE_PRODUCT_MAP)) {
    const needle = `"idProduct":${productId},`;
    const pos = rawText.indexOf(needle);
    if (pos === -1) continue;

    const start = rawText.lastIndexOf('{', pos);
    const end = rawText.indexOf('}', pos);
    if (start === -1 || end === -1 || end <= start) continue;

    try {
      const pg = JSON.parse(rawText.slice(start, end + 1));
      prices[tcgdexId] = {
        updated: nowIso,
        idProduct: productId,
        trend: pg.trend ?? null,
        avg: pg.avg ?? null,
        low: pg.low ?? null,
        avg1: pg.avg1 ?? null,
        avg7: pg.avg7 ?? null,
        avg30: pg.avg30 ?? null,
        trendHolo: pg['trend-holo'] ?? null,
        avgHolo: pg['avg-holo'] ?? null,
        lowHolo: pg['low-holo'] ?? null,
      };
    } catch {
      // Skip malformed entry
    }
  }

  return { updated: nowIso, source: 'cardmarket-s3-live', prices };
}

export async function onRequestGet({ request, waitUntil }) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request('https://pokebinder.internal/api/cm-vintage/v1', {
    method: 'GET',
  });

  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return cached;
    }
  }

  try {
    const upstream = await fetch(CM_PRICE_GUIDE_URL, {
      headers: { Accept: 'application/json' },
    });
    if (!upstream.ok) {
      return new Response(
        JSON.stringify({ error: `Cardmarket S3 HTTP ${upstream.status}` }),
        {
          status: 502,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }
      );
    }

    const rawText = await upstream.text();
    const payload = extractMappedPricesFromRawJson(rawText);

    const response = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${EDGE_CACHE_TTL_SECONDS}, s-maxage=${EDGE_CACHE_TTL_SECONDS}`,
      },
    });

    if (cache) {
      const putPromise = cache.put(cacheKey, response.clone());
      if (typeof waitUntil === 'function') waitUntil(putPromise);
      else await putPromise;
    }

    return response;
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Errore recupero Cardmarket Price Guide',
      }),
      {
        status: 502,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      }
    );
  }
}
