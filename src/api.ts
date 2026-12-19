import type {
  Album,
  AlbumTheme,
  AppInfo,
  AppSettings,
  CardCondition,
  CardEntry,
  CardLanguage,
  CardVariant,
  Currency,
  RecognitionResponse,
  TcgSearchResult,
} from './types';
import {
  computeClientPrices,
  getClientCardDetail,
  getClientDemoCards,
  recognizeClientWithGemini,
  searchClientTcg,
} from './utils/clientTcg';
import {
  compressPhotoToDataUrl,
  loadBrowserState,
  makeClientId,
  sanitizeBrowserSettings,
  saveBrowserState,
} from './utils/localStore';

let backendModePromise: Promise<'server' | 'browser'> | null = null;

async function detectMode(): Promise<'server' | 'browser'> {
  if (!backendModePromise) {
    backendModePromise = (async () => {
      try {
        const res = await fetch('/api/info', { method: 'GET' });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          return 'server';
        }
      } catch {
        // Static hosting (e.g., Cloudflare Pages) -> browser IndexedDB + direct TCGdex mode
      }
      return 'browser';
    })();
  }
  return backendModePromise;
}

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Errore HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  getInfo: async (): Promise<AppInfo> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch('/api/info').then((r) => handleJson<AppInfo>(r));
    }
    const state = await loadBrowserState();
    return {
      app: 'PokéBinder',
      version: '1.0.0',
      lanUrls: [],
      settings: sanitizeBrowserSettings(state.settings),
    };
  },

  getCollection: async (): Promise<{ albums: Album[]; cards: CardEntry[]; settings: AppSettings }> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch('/api/collection').then((r) =>
        handleJson<{ albums: Album[]; cards: CardEntry[]; settings: AppSettings }>(r)
      );
    }
    const state = await loadBrowserState();
    return {
      albums: state.albums,
      cards: state.cards,
      settings: sanitizeBrowserSettings(state.settings),
    };
  },

  updateSettings: async (payload: {
    currency?: Currency;
    language?: CardLanguage;
    geminiApiKey?: string;
  }): Promise<{ settings: AppSettings }> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then((r) => handleJson<{ settings: AppSettings }>(r));
    }
    const state = await loadBrowserState();
    if (payload.currency === 'EUR' || payload.currency === 'USD') state.settings.currency = payload.currency;
    if (payload.language) state.settings.language = payload.language;
    if (typeof payload.geminiApiKey === 'string') state.settings.geminiApiKey = payload.geminiApiKey.trim();
    await saveBrowserState(state);
    return { settings: sanitizeBrowserSettings(state.settings) };
  },

  createAlbum: async (payload: { name: string; description?: string; theme: AlbumTheme }): Promise<Album> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch('/api/albums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then((r) => handleJson<Album>(r));
    }
    const state = await loadBrowserState();
    const album: Album = {
      id: makeClientId('album'),
      name: payload.name.trim(),
      description: (payload.description || '').trim(),
      theme: payload.theme,
      createdAt: new Date().toISOString(),
    };
    state.albums.push(album);
    await saveBrowserState(state);
    return album;
  },

  updateAlbum: async (
    id: string,
    payload: Partial<Pick<Album, 'name' | 'description' | 'theme'>>
  ): Promise<Album> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch(`/api/albums/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then((r) => handleJson<Album>(r));
    }
    const state = await loadBrowserState();
    const album = state.albums.find((a) => a.id === id);
    if (!album) throw new Error('Raccoglitore non trovato.');
    if (payload.name) album.name = payload.name.trim();
    if (payload.description !== undefined) album.description = payload.description.trim();
    if (payload.theme) album.theme = payload.theme;
    await saveBrowserState(state);
    return album;
  },

  deleteAlbum: async (id: string): Promise<{ ok: boolean; reassignedTo: string }> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch(`/api/albums/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) =>
        handleJson<{ ok: boolean; reassignedTo: string }>(r)
      );
    }
    const state = await loadBrowserState();
    if (state.albums.length <= 1) throw new Error('Deve rimanere almeno un raccoglitore.');
    const fallback = state.albums.find((a) => a.id !== id)!;
    state.cards = state.cards.map((c) => (c.albumId === id ? { ...c, albumId: fallback.id } : c));
    state.albums = state.albums.filter((a) => a.id !== id);
    await saveBrowserState(state);
    return { ok: true, reassignedTo: fallback.id };
  },

  addCard: async (formData: FormData): Promise<CardEntry> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch('/api/cards', {
        method: 'POST',
        body: formData,
      }).then((r) => handleJson<CardEntry>(r));
    }

    const state = await loadBrowserState();
    const photoEntry = formData.get('photo');
    let photoUrl = String(formData.get('photoUrl') || '');
    if (photoEntry instanceof File && photoEntry.size > 0) {
      photoUrl = await compressPhotoToDataUrl(photoEntry);
    }

    const rawPricing = formData.get('pricing');
    let parsedPricing = null;
    if (typeof rawPricing === 'string' && rawPricing) {
      try {
        parsedPricing = JSON.parse(rawPricing);
      } catch {
        parsedPricing = null;
      }
    }

    const variant = (String(formData.get('variant') || 'normal') as CardVariant) || 'normal';
    const pricing =
      parsedPricing && (parsedPricing.cardmarket || parsedPricing.tcgplayer)
        ? computeClientPrices(parsedPricing, variant)
        : parsedPricing || { eur: null, usd: null, cardmarket: null, tcgplayer: null };

    let types: string[] = [];
    const rawTypes = formData.get('types');
    if (typeof rawTypes === 'string' && rawTypes) {
      try {
        types = JSON.parse(rawTypes);
      } catch {
        types = [];
      }
    }

    const rawPurchase = String(formData.get('purchasePrice') || '').trim();
    const rawCustomPrice = String(formData.get('customPrice') || '')
      .trim()
      .replace(',', '.');
    const parsedCustomPrice =
      rawCustomPrice !== '' && !Number.isNaN(Number(rawCustomPrice))
        ? Number(rawCustomPrice)
        : null;
    const card: CardEntry = {
      id: makeClientId('card'),
      albumId: String(formData.get('albumId') || state.albums[0].id),
      tcgdexId: String(formData.get('tcgdexId') || ''),
      name: String(formData.get('name') || 'Carta Pokémon').trim(),
      setName: String(formData.get('setName') || 'Edizione sconosciuta').trim(),
      setId: String(formData.get('setId') || ''),
      localId: String(formData.get('localId') || '').trim(),
      setTotal: formData.get('setTotal') ? Number(formData.get('setTotal')) : null,
      rarity: String(formData.get('rarity') || ''),
      types,
      language: (String(formData.get('language') || state.settings.language) as CardLanguage) || 'it',
      variant,
      condition: (String(formData.get('condition') || 'NM') as CardCondition) || 'NM',
      grade: String(formData.get('grade') || '').trim() || undefined,
      quantity: Math.max(1, Number(formData.get('quantity')) || 1),
      purchasePrice: rawPurchase !== '' ? Number(rawPurchase) : null,
      customPrice: parsedCustomPrice,
      notes: String(formData.get('notes') || '').trim(),
      photoUrl,
      officialImage: String(formData.get('officialImage') || ''),
      pricing,
      priceUpdatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };

    state.cards.unshift(card);
    await saveBrowserState(state);
    return card;
  },

  updateCard: async (id: string, body: FormData | Record<string, unknown>): Promise<CardEntry> => {
    const mode = await detectMode();
    if (mode === 'server') {
      const isForm = body instanceof FormData;
      return fetch(`/api/cards/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: isForm ? undefined : { 'Content-Type': 'application/json' },
        body: isForm ? body : JSON.stringify(body),
      }).then((r) => handleJson<CardEntry>(r));
    }

    const state = await loadBrowserState();
    const card = state.cards.find((c) => c.id === id);
    if (!card) throw new Error('Carta non trovata.');

    if (body instanceof FormData) {
      const photoEntry = body.get('photo');
      if (photoEntry instanceof File && photoEntry.size > 0) {
        card.photoUrl = await compressPhotoToDataUrl(photoEntry);
      }
    } else {
      if (typeof body.albumId === 'string') card.albumId = body.albumId;
      if (typeof body.language === 'string') card.language = body.language as CardLanguage;
      if (typeof body.condition === 'string') card.condition = body.condition as CardCondition;
      if (typeof body.grade === 'string') card.grade = body.grade.trim() || undefined;
      if (typeof body.variant === 'string') {
        card.variant = body.variant as CardVariant;
        if (card.pricing?.cardmarket || card.pricing?.tcgplayer) {
          card.pricing = computeClientPrices(card.pricing, card.variant);
        }
      }
      if (body.quantity !== undefined) card.quantity = Math.max(1, Number(body.quantity) || 1);
      if (body.purchasePrice !== undefined) {
        card.purchasePrice =
          body.purchasePrice === null || body.purchasePrice === '' ? null : Number(body.purchasePrice);
      }
      if (body.customPrice !== undefined) {
        card.customPrice =
          body.customPrice === null || body.customPrice === '' ? null : Number(body.customPrice);
      }
      if (typeof body.notes === 'string') card.notes = body.notes.trim();
    }

    await saveBrowserState(state);
    return card;
  },

  deleteCard: async (id: string): Promise<{ ok: boolean }> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch(`/api/cards/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) =>
        handleJson<{ ok: boolean }>(r)
      );
    }
    const state = await loadBrowserState();
    state.cards = state.cards.filter((c) => c.id !== id);
    await saveBrowserState(state);
    return { ok: true };
  },

  getTcgCard: async (tcgdexId: string, lang: CardLanguage = 'it'): Promise<TcgSearchResult | null> => {
    const mode = await detectMode();
    if (mode === 'server') {
      try {
        const r = await fetch(`/api/tcg/card/${encodeURIComponent(lang)}/${encodeURIComponent(tcgdexId)}`);
        if (!r.ok) return null;
        return (await r.json()) as TcgSearchResult;
      } catch {
        return null;
      }
    }
    return getClientCardDetail(tcgdexId, lang);
  },

  searchTcg: async (params: {
    q?: string;
    localId?: string;
    setName?: string;
    lang?: CardLanguage;
  }): Promise<{ results: TcgSearchResult[] }> => {
    const mode = await detectMode();
    if (mode === 'server') {
      const usp = new URLSearchParams();
      if (params.q) usp.set('q', params.q);
      if (params.localId) usp.set('localId', params.localId);
      if (params.setName) usp.set('setName', params.setName);
      if (params.lang) usp.set('lang', params.lang);
      return fetch(`/api/tcg/search?${usp.toString()}`).then((r) =>
        handleJson<{ results: TcgSearchResult[] }>(r)
      );
    }
    const results = await searchClientTcg(params);
    return { results };
  },

  recognizePhoto: async (file: File, language: CardLanguage): Promise<RecognitionResponse> => {
    const mode = await detectMode();
    if (mode === 'server') {
      const fd = new FormData();
      fd.append('photo', file);
      fd.append('language', language);
      return fetch('/api/recognize', { method: 'POST', body: fd }).then((r) =>
        handleJson<RecognitionResponse>(r)
      );
    }
    const state = await loadBrowserState();
    return recognizeClientWithGemini(file, state.settings.geminiApiKey, language);
  },

  refreshCardPrice: async (id: string): Promise<CardEntry> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch(`/api/cards/${encodeURIComponent(id)}/refresh-price`, { method: 'POST' }).then((r) =>
        handleJson<CardEntry>(r)
      );
    }
    const state = await loadBrowserState();
    const card = state.cards.find((c) => c.id === id);
    if (!card || !card.tcgdexId) throw new Error('Carta non collegata a TCGdex.');
    const fresh = await getClientCardDetail(card.tcgdexId, card.language || 'it');
    if (!fresh) throw new Error('Prezzi non disponibili su TCGdex.');
    card.pricing = computeClientPrices(fresh.pricing, card.variant || 'normal');
    if (!card.officialImage && fresh.officialImage) card.officialImage = fresh.officialImage;
    card.priceUpdatedAt = new Date().toISOString();
    await saveBrowserState(state);
    return card;
  },

  refreshAllPrices: async (): Promise<{ updated: number; cards: CardEntry[] }> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch('/api/prices/refresh-all', { method: 'POST' }).then((r) =>
        handleJson<{ updated: number; cards: CardEntry[] }>(r)
      );
    }
    const initial = await loadBrowserState();
    const linked = initial.cards.filter((c) => Boolean(c.tcgdexId));
    const updates = new Map<string, { pricing: CardEntry['pricing']; priceUpdatedAt: string; officialImage?: string }>();

    for (let i = 0; i < linked.length; i += 5) {
      await Promise.all(
        linked.slice(i, i + 5).map(async (card) => {
          const fresh = await getClientCardDetail(card.tcgdexId, card.language || 'it');
          if (fresh) {
            updates.set(card.id, {
              pricing: computeClientPrices(fresh.pricing, card.variant || 'normal'),
              priceUpdatedAt: new Date().toISOString(),
              officialImage: fresh.officialImage,
            });
          }
        })
      );
    }

    // Re-read latest state right before saving so concurrent edits/new cards are never overwritten
    const latest = await loadBrowserState();
    let updated = 0;
    for (const card of latest.cards) {
      const upd = updates.get(card.id);
      if (upd) {
        card.pricing = computeClientPrices(upd.pricing, card.variant || 'normal');
        if (!card.officialImage && upd.officialImage) card.officialImage = upd.officialImage;
        card.priceUpdatedAt = upd.priceUpdatedAt;
        updated += 1;
      }
    }
    if (updated > 0) {
      await saveBrowserState(latest);
    }
    return { updated, cards: latest.cards };
  },

  /**
   * Silently refreshes ONLY linked cards without a manual customPrice whose `priceUpdatedAt`
   * is older than `maxAgeMs` (default 24h), merging safely without clobbering concurrent edits.
   */
  refreshStalePrices: async (
    maxAgeMs = 24 * 60 * 60 * 1000
  ): Promise<{ updated: number; updates: Record<string, { pricing: CardEntry['pricing']; priceUpdatedAt: string; officialImage?: string }> }> => {
    const mode = await detectMode();
    const now = Date.now();

    if (mode === 'server') {
      const col = await fetch('/api/collection').then((r) =>
        handleJson<{ cards: CardEntry[] }>(r)
      );
      const stale = col.cards.filter((c) => {
        if (!c.tcgdexId) return false;
        if (c.customPrice !== null && c.customPrice !== undefined) return false;
        const ts = c.priceUpdatedAt ? Date.parse(c.priceUpdatedAt) : 0;
        return !Number.isFinite(ts) || now - ts >= maxAgeMs;
      });
      if (stale.length === 0) return { updated: 0, updates: {} };
      const res = await fetch('/api/prices/refresh-all', { method: 'POST' }).then((r) =>
        handleJson<{ updated: number; cards: CardEntry[] }>(r)
      );
      const updates: Record<string, { pricing: CardEntry['pricing']; priceUpdatedAt: string; officialImage?: string }> = {};
      for (const c of res.cards) {
        updates[c.id] = { pricing: c.pricing, priceUpdatedAt: c.priceUpdatedAt, officialImage: c.officialImage };
      }
      return { updated: res.updated, updates };
    }

    const initial = await loadBrowserState();
    const stale = initial.cards.filter((c) => {
      if (!c.tcgdexId) return false;
      if (c.customPrice !== null && c.customPrice !== undefined) return false;
      const ts = c.priceUpdatedAt ? Date.parse(c.priceUpdatedAt) : 0;
      return !Number.isFinite(ts) || now - ts >= maxAgeMs;
    });

    if (stale.length === 0) {
      return { updated: 0, updates: {} };
    }

    const updates: Record<string, { pricing: CardEntry['pricing']; priceUpdatedAt: string; officialImage?: string }> = {};
    for (let i = 0; i < stale.length; i += 4) {
      await Promise.all(
        stale.slice(i, i + 4).map(async (card) => {
          try {
            const fresh = await getClientCardDetail(card.tcgdexId, card.language || 'it');
            if (fresh) {
              updates[card.id] = {
                pricing: computeClientPrices(fresh.pricing, card.variant || 'normal'),
                priceUpdatedAt: new Date().toISOString(),
                officialImage: fresh.officialImage,
              };
            }
          } catch {
            // Skip transient per-card network errors silently
          }
        })
      );
    }

    const updatedIds = Object.keys(updates);
    if (updatedIds.length === 0) {
      return { updated: 0, updates: {} };
    }

    const latest = await loadBrowserState();
    let applied = 0;
    for (const card of latest.cards) {
      const upd = updates[card.id];
      if (upd && (card.customPrice === null || card.customPrice === undefined)) {
        card.pricing = computeClientPrices(upd.pricing, card.variant || 'normal');
        if (!card.officialImage && upd.officialImage) card.officialImage = upd.officialImage;
        card.priceUpdatedAt = upd.priceUpdatedAt;
        applied += 1;
      }
    }

    if (applied > 0) {
      await saveBrowserState(latest);
    }
    return { updated: applied, updates };
  },

  seedDemoCards: async (albumId: string): Promise<{ added: CardEntry[]; cards: CardEntry[] }> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch('/api/demo/seed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ albumId }),
      }).then((r) => handleJson<{ added: CardEntry[]; cards: CardEntry[] }>(r));
    }
    const state = await loadBrowserState();
    const demos = await getClientDemoCards(state.settings.language || 'it');
    const added: CardEntry[] = demos.map((d) => ({
      id: makeClientId('card'),
      albumId,
      tcgdexId: d.tcgdexId,
      name: d.name,
      setName: d.setName,
      setId: d.setId,
      localId: d.localId,
      setTotal: d.setTotal,
      rarity: d.rarity,
      types: d.types,
      language: d.lang,
      variant: 'holo',
      condition: 'NM',
      quantity: 1,
      purchasePrice: null,
      notes: 'Carta dimostrativa caricata da TCGdex',
      photoUrl: '',
      officialImage: d.officialImage,
      pricing: d.pricing,
      priceUpdatedAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    }));
    state.cards.push(...added);
    await saveBrowserState(state);
    return { added, cards: state.cards };
  },

  exportBackupJson: async (): Promise<string> => {
    const mode = await detectMode();
    if (mode === 'server') {
      const res = await fetch('/api/backup/export');
      return await res.text();
    }
    const state = await loadBrowserState();
    return JSON.stringify(
      {
        version: 1,
        albums: state.albums,
        cards: state.cards,
        settings: sanitizeBrowserSettings(state.settings),
        exportedAt: new Date().toISOString(),
      },
      null,
      2
    );
  },

  importBackup: async (
    data: unknown
  ): Promise<{ albums: Album[]; cards: CardEntry[]; settings: AppSettings }> => {
    const mode = await detectMode();
    if (mode === 'server') {
      return fetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }).then((r) => handleJson<{ albums: Album[]; cards: CardEntry[]; settings: AppSettings }>(r));
    }
    const payload = data as { albums?: Album[]; cards?: CardEntry[]; settings?: Partial<AppSettings> };
    if (!payload || !Array.isArray(payload.albums) || !Array.isArray(payload.cards)) {
      throw new Error('File di backup non valido.');
    }
    const state = await loadBrowserState();
    const next = {
      albums: payload.albums.length > 0 ? payload.albums : state.albums,
      cards: payload.cards,
      settings: {
        ...state.settings,
        currency: payload.settings?.currency === 'USD' ? ('USD' as Currency) : ('EUR' as Currency),
        language: (payload.settings?.language as CardLanguage) || state.settings.language,
      },
    };
    await saveBrowserState(next);
    return {
      albums: next.albums,
      cards: next.cards,
      settings: sanitizeBrowserSettings(next.settings),
    };
  },
};
