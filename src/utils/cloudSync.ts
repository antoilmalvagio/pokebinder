import type { Album, AppSettings, CardEntry } from '../types';

const SYNC_CODE_KEY = 'pokebinder-cloud-sync-code';
const LAST_SYNC_KEY = 'pokebinder-cloud-last-sync';

export interface CloudPullResponse {
  exists: boolean;
  updatedAt: string | null;
  settings: { currency?: 'EUR' | 'USD'; language?: AppSettings['language'] } | null;
  albums: Album[];
  cards: CardEntry[];
}

export function normalizeSyncCode(code: string): string {
  return code.trim().toUpperCase().replace(/\s+/g, '');
}

export function generateSyncCode(): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `POKE-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function getSavedSyncCode(): string {
  try {
    return localStorage.getItem(SYNC_CODE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveSyncCode(code: string): void {
  try {
    const clean = normalizeSyncCode(code);
    if (clean) localStorage.setItem(SYNC_CODE_KEY, clean);
    else localStorage.removeItem(SYNC_CODE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getLastSyncTime(): string {
  try {
    return localStorage.getItem(LAST_SYNC_KEY) || '';
  } catch {
    return '';
  }
}

export function setLastSyncTime(iso: string): void {
  try {
    if (iso) localStorage.setItem(LAST_SYNC_KEY, iso);
    else localStorage.removeItem(LAST_SYNC_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function checkCloudAvailable(): Promise<boolean> {
  try {
    const res = await fetch('/api/cloud/status', { cache: 'no-store' });
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('application/json')) return false;
    const data = (await res.json()) as { cloudAvailable?: boolean };
    return Boolean(data.cloudAvailable);
  } catch {
    return false;
  }
}

export async function pullFromCloud(syncCode: string): Promise<CloudPullResponse> {
  const res = await fetch('/api/cloud/pull', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ syncCode: normalizeSyncCode(syncCode) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Errore Cloud Pull (${res.status})`);
  }
  return data as CloudPullResponse;
}

export async function pushToCloud(
  syncCode: string,
  payload: {
    albums: Album[];
    cards: CardEntry[];
    settings: Pick<AppSettings, 'currency' | 'language'>;
    mode?: 'replace' | 'upsert';
  }
): Promise<{ ok: boolean; updatedAt: string }> {
  const res = await fetch('/api/cloud/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      syncCode: normalizeSyncCode(syncCode),
      albums: payload.albums,
      cards: payload.cards,
      settings: {
        currency: payload.settings.currency,
        language: payload.settings.language,
      },
      mode: payload.mode || 'replace',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Errore Cloud Push (${res.status})`);
  }
  const typed = data as { ok: boolean; updatedAt: string };
  if (typed.updatedAt) setLastSyncTime(typed.updatedAt);
  return typed;
}

/**
 * Safely merges local and cloud albums/cards by ID without losing cards scanned offline on either device.
 */
export function mergeCollections(
  local: { albums: Album[]; cards: CardEntry[] },
  remote: { albums: Album[]; cards: CardEntry[] }
): { albums: Album[]; cards: CardEntry[] } {
  const albumMap = new Map<string, Album>();
  for (const a of remote.albums) albumMap.set(a.id, a);
  for (const a of local.albums) {
    if (!albumMap.has(a.id)) albumMap.set(a.id, a);
  }
  const mergedAlbums = Array.from(albumMap.values());
  const validAlbumIds = new Set(mergedAlbums.map((a) => a.id));
  const fallbackAlbumId = mergedAlbums[0]?.id || 'album-main';

  const cardMap = new Map<string, CardEntry>();
  for (const c of remote.cards) {
    cardMap.set(c.id, validAlbumIds.has(c.albumId) ? c : { ...c, albumId: fallbackAlbumId });
  }
  for (const c of local.cards) {
    if (!cardMap.has(c.id)) {
      cardMap.set(c.id, validAlbumIds.has(c.albumId) ? c : { ...c, albumId: fallbackAlbumId });
    }
  }

  const mergedCards = Array.from(cardMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  return { albums: mergedAlbums, cards: mergedCards };
}
