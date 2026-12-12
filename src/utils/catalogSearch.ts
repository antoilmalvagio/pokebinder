import { getVisualCatalogMeta, type VisualMatchCandidate } from './liveVisualIndex';

export type CatalogTypeFilter =
  | 'all'
  | 'ex'
  | 'special'
  | 'common'
  | 'uncommon'
  | 'rare'
  | 'promo';

export type CatalogEraFilter =
  | 'all'
  | 'vintage_2002_2007'
  | 'wotc_1999_2002'
  | 'mid_2007_2019'
  | 'modern';

export interface CatalogFilterOption<T extends string> {
  id: T;
  label: string;
}

export const CATALOG_TYPE_OPTIONS: CatalogFilterOption<CatalogTypeFilter>[] = [
  { id: 'all', label: 'Tutte' },
  { id: 'ex', label: 'ex / EX' },
  { id: 'special', label: '★ / δ / V / GX' },
  { id: 'common', label: 'Comune ●' },
  { id: 'uncommon', label: 'Non comune ◆' },
  { id: 'rare', label: 'Rara / Holo ★' },
  { id: 'promo', label: 'Promo' },
];

export const CATALOG_ERA_OPTIONS: CatalogFilterOption<CatalogEraFilter>[] = [
  { id: 'all', label: 'Tutte le ere' },
  { id: 'vintage_2002_2007', label: '2002–2007 (EX / e-Card)' },
  { id: 'wotc_1999_2002', label: '1999–2002 (WotC)' },
  { id: 'mid_2007_2019', label: '2007–2019' },
  { id: 'modern', label: '2020+ Moderne' },
];

const TCGDEX_ASSETS = 'https://assets.tcgdex.net/';
const TCGDEX_BASE = 'https://api.tcgdex.net/v2';

const POCKET_DIGITAL_RE = /^(?:[AB]\d|P-A)/i;
const EX_NAME_RE = /(?:\bex\b|-ex\b)/i;
const SPECIAL_NAME_RE =
  /(?:\b(?:v|vmax|vstar|gx|lv\.?\s*x|prime|break|turbo|radiant|lucente|leggenda|legend)\b|[★☆δ]|^m\s+)/i;

const ERA_2002_2007_RE = /^(?:ecard\d+|ex\d+|np|pop[1-5]|tk\d+[ab]?)$/i;
const ERA_1999_2002_RE = /^(?:base\d+|basep|gym\d+|neo\d+|lc)$/i;
const ERA_2007_2019_RE =
  /^(?:dp\d+|dpp|pl\d+|hgss\d+|hgssp|pop[6-9]|col\d+|bw\d+|bwp|xy\d+|xyp|g1|sm\d+|smp|sma|det1|dv1|dc1|rc)$/i;
const PROMO_SET_RE = /^(?:basep|np|dpp|hgssp|bwp|xyp|smp|swshp|svp|pop\d+|fut20|cel25)$/i;

// In-memory cache of TCGdex card IDs per rarity bucket (fetched once on demand, 0ms thereafter)
const rarityIdCache = new Map<string, Promise<Set<string> | null>>();

function getRarityIds(bucket: 'common' | 'uncommon' | 'rare' | 'promo'): Promise<Set<string> | null> {
  const existing = rarityIdCache.get(bucket);
  if (existing) return existing;

  const queryParam =
    bucket === 'common'
      ? 'eq:Common'
      : bucket === 'uncommon'
        ? 'eq:Uncommon'
        : bucket === 'promo'
          ? 'Promo'
          : 'Rare';

  const promise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const res = await fetch(
          `${TCGDEX_BASE}/en/cards?rarity=${encodeURIComponent(queryParam)}`,
          { signal: controller.signal, headers: { Accept: 'application/json' } }
        );
        if (!res.ok) return null;
        const rows = (await res.json()) as Array<{ id?: string }>;
        if (!Array.isArray(rows)) return null;
        const set = new Set<string>();
        for (const r of rows) {
          if (r?.id) set.add(r.id);
        }
        return set;
      } finally {
        clearTimeout(timer);
      }
    } catch {
      rarityIdCache.delete(bucket);
      return null;
    }
  })();

  rarityIdCache.set(bucket, promise);
  return promise;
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

function getSetIdFromCardId(tcgdexId: string): string {
  const idx = tcgdexId.lastIndexOf('-');
  return idx > 0 ? tcgdexId.slice(0, idx) : tcgdexId;
}

function matchesEra(setId: string, era: CatalogEraFilter): boolean {
  if (era === 'all') return true;
  if (era === 'vintage_2002_2007') return ERA_2002_2007_RE.test(setId);
  if (era === 'wotc_1999_2002') return ERA_1999_2002_RE.test(setId);
  if (era === 'mid_2007_2019') return ERA_2007_2019_RE.test(setId);
  // modern: anything physical not in the earlier eras
  return (
    !ERA_2002_2007_RE.test(setId) &&
    !ERA_1999_2002_RE.test(setId) &&
    !ERA_2007_2019_RE.test(setId)
  );
}

export interface CatalogSearchParams {
  query: string;
  typeFilter: CatalogTypeFilter;
  eraFilter: CatalogEraFilter;
}

export interface CatalogSearchResult {
  items: VisualMatchCandidate[];
  total: number;
  rarityFilterApplied: boolean;
}

export interface CatalogSuggestion {
  label: string;
  query: string;
  count: number;
  kind: 'card' | 'set';
}

/**
 * Instant (<1ms) type-ahead autocomplete suggestions across all 22,120 physical cards & sets.
 * Suggests Pokémon names (including `ex / EX` variants separately!) and matching set names.
 */
export async function getCatalogSuggestions(
  rawQuery: string,
  eraFilter: CatalogEraFilter = 'all',
  limit = 8
): Promise<CatalogSuggestion[]> {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 2) return [];

  const meta = await getVisualCatalogMeta();
  const nameCounts = new Map<string, { label: string; count: number; starts: boolean; isEx: boolean }>();
  const setCounts = new Map<string, { label: string; count: number; starts: boolean }>();

  for (let i = 0; i < meta.length; i++) {
    const [tcgdexId, name, setName] = meta[i];
    if (POCKET_DIGITAL_RE.test(tcgdexId)) continue;
    const setId = getSetIdFromCardId(tcgdexId);
    if (!matchesEra(setId, eraFilter)) continue;

    const nameLower = name.toLowerCase();
    if (nameLower.includes(q)) {
      const prev = nameCounts.get(nameLower);
      if (prev) {
        prev.count += 1;
      } else {
        nameCounts.set(nameLower, {
          label: name,
          count: 1,
          starts: nameLower.startsWith(q),
          isEx: EX_NAME_RE.test(name),
        });
      }
    }

    const setLower = setName.toLowerCase();
    if (setLower.includes(q)) {
      const prev = setCounts.get(setLower);
      if (prev) {
        prev.count += 1;
      } else {
        setCounts.set(setLower, {
          label: setName,
          count: 1,
          starts: setLower.startsWith(q),
        });
      }
    }
  }

  const cardSuggs: CatalogSuggestion[] = Array.from(nameCounts.values())
    .sort((a, b) => {
      if (a.starts !== b.starts) return a.starts ? -1 : 1;
      // Keep base Pokémon name and its `ex` version right next to each other at the top
      const aExact = a.label.toLowerCase() === q ? 1 : 0;
      const bExact = b.label.toLowerCase() === q ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      if (b.count !== a.count) return b.count - a.count;
      if (a.isEx !== b.isEx) return a.isEx ? -1 : 1;
      return a.label.localeCompare(b.label, 'it');
    })
    .slice(0, Math.max(1, limit - 2))
    .map((x) => ({
      label: x.label,
      query: x.label,
      count: x.count,
      kind: 'card',
    }));

  const setSuggs: CatalogSuggestion[] = Array.from(setCounts.values())
    .sort((a, b) => {
      if (a.starts !== b.starts) return a.starts ? -1 : 1;
      return b.count - a.count;
    })
    .slice(0, 2)
    .map((x) => ({
      label: x.label,
      query: x.label,
      count: x.count,
      kind: 'set',
    }));

  return [...cardSuggs, ...setSuggs].slice(0, limit);
}

/**
 * Searches ALL ~22,120 physical Pokémon TCG cards (IT + EN merged) without the 12-card cutoff,
 * preserving every `ex / EX / ★ / δ / V / GX` variant and supporting Rarity + Era filters.
 */
export async function searchFullCatalog({
  query,
  typeFilter,
  eraFilter,
}: CatalogSearchParams): Promise<CatalogSearchResult> {
  const [meta, raritySet] = await Promise.all([
    getVisualCatalogMeta(),
    typeFilter === 'common' ||
    typeFilter === 'uncommon' ||
    typeFilter === 'rare' ||
    typeFilter === 'promo'
      ? getRarityIds(typeFilter)
      : Promise.resolve(null),
  ]);

  const rawQ = query.trim();
  let inferredNum = '';
  let cleanText = rawQ;

  // Parse "Deoxys 99/107", "Deoxys 99", "#35", or pure "99/107"
  if (rawQ) {
    const slashMatch = rawQ.match(/\b(\d{1,3}[a-zA-Z]?)\s*\/\s*\d{1,3}\b/);
    if (slashMatch) {
      inferredNum = normalizeLocalId(slashMatch[1]);
      cleanText = rawQ.replace(slashMatch[0], '').trim();
    } else if (/^#?\d{1,3}[a-zA-Z]?$/.test(rawQ)) {
      inferredNum = normalizeLocalId(rawQ);
      cleanText = '';
    } else {
      const trailingNum = rawQ.match(/\s+#?(\d{1,3})$/);
      if (trailingNum && rawQ.replace(trailingNum[0], '').trim().length >= 2) {
        inferredNum = normalizeLocalId(trailingNum[1]);
        cleanText = rawQ.replace(trailingNum[0], '').trim();
      }
    }
  }

  const tokens = cleanText
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const fullLower = cleanText.toLowerCase();
  const scored: Array<{ candidate: VisualMatchCandidate; rank: number }> = [];

  for (let i = 0; i < meta.length; i++) {
    const [tcgdexId, name, setName, localId, primarySuffix, fallbackEnSuffix] = meta[i];

    // Skip digital-only TCG Pocket cards from physical card search
    if (POCKET_DIGITAL_RE.test(tcgdexId)) continue;

    const setId = getSetIdFromCardId(tcgdexId);
    if (!matchesEra(setId, eraFilter)) continue;

    // Type / Rarity filter
    if (typeFilter === 'ex') {
      if (!EX_NAME_RE.test(name)) continue;
    } else if (typeFilter === 'special') {
      if (!SPECIAL_NAME_RE.test(name)) continue;
    } else if (typeFilter === 'promo') {
      const inPromoSet = PROMO_SET_RE.test(setId);
      const inRarity = raritySet ? raritySet.has(tcgdexId) : false;
      if (!inPromoSet && !inRarity) continue;
    } else if (
      (typeFilter === 'common' || typeFilter === 'uncommon' || typeFilter === 'rare') &&
      raritySet
    ) {
      if (!raritySet.has(tcgdexId)) continue;
    }

    const nameLower = name.toLowerCase();
    const setLower = setName.toLowerCase();
    const idLower = tcgdexId.toLowerCase();
    const normCardNum = normalizeLocalId(localId);

    // Number filter when user explicitly typed a number
    if (inferredNum && normCardNum !== inferredNum && !localId.toLowerCase().includes(inferredNum)) {
      continue;
    }

    // Text tokens must all match somewhere across name, setName, or tcgdexId
    let textScore = 0;
    if (tokens.length > 0) {
      let matchedAll = true;
      for (const tok of tokens) {
        if (nameLower.includes(tok)) {
          textScore += 25;
        } else if (setLower.includes(tok) || idLower.includes(tok)) {
          textScore += 14;
        } else {
          matchedAll = false;
          break;
        }
      }
      if (!matchedAll) continue;
    }

    // Fair ranking: NEVER bury `Deoxys ex` or `Deoxys ★` underneath plain `Deoxys`!
    let rank = textScore;
    if (inferredNum && normCardNum === inferredNum) rank += 120;

    if (fullLower) {
      if (nameLower === fullLower) {
        rank += 34;
      } else if (
        nameLower.startsWith(`${fullLower} `) ||
        nameLower.startsWith(`${fullLower}-`)
      ) {
        // Equal priority for "Deoxys ex", "Deoxys-EX", "Deoxys ★", "Deoxys δ", "Charizard ex"!
        rank += 36;
      } else if (nameLower.startsWith(fullLower)) {
        rank += 24;
      }
    }

    // Slight boost to `ex / EX / ★` cards when user searches by Pokémon name so iconic variants surface early too
    if (EX_NAME_RE.test(name)) rank += 4;
    else if (SPECIAL_NAME_RE.test(name)) rank += 2;

    // Vintage EX/e-Card sets ordered cleanly by set & number
    if (ERA_2002_2007_RE.test(setId)) rank += 1;

    const primaryBase = primarySuffix.startsWith('http')
      ? primarySuffix
      : `${TCGDEX_ASSETS}${primarySuffix}`;
    const fallbackBase = fallbackEnSuffix
      ? fallbackEnSuffix.startsWith('http')
        ? fallbackEnSuffix
        : `${TCGDEX_ASSETS}${fallbackEnSuffix}`
      : primaryBase;

    scored.push({
      rank,
      candidate: {
        tcgdexId,
        name,
        setName,
        localId,
        officialImage: `${primaryBase}/high.webp`,
        officialThumb: `${primaryBase}/low.webp`,
        fallbackImage: `${fallbackBase}/high.webp`,
        fallbackThumb: `${fallbackBase}/low.webp`,
        score: 100,
      },
    });
  }

  scored.sort((a, b) => {
    if (b.rank !== a.rank) return b.rank - a.rank;
    // Secondary sort: group by set name & numeric card ID cleanly
    const setCmp = a.candidate.setName.localeCompare(b.candidate.setName, 'it');
    if (setCmp !== 0) return setCmp;
    return a.candidate.localId.localeCompare(b.candidate.localId, undefined, { numeric: true });
  });

  return {
    items: scored.map((s) => s.candidate),
    total: scored.length,
    rarityFilterApplied: Boolean(
      typeFilter === 'all' ||
        typeFilter === 'ex' ||
        typeFilter === 'special' ||
        typeFilter === 'promo' ||
        raritySet
    ),
  };
}
