import type { Album, AppSettings, CardEntry, CardLanguage, Currency } from '../types';

const DB_NAME = 'pokebinder-cloud-db';
const DB_VERSION = 1;
const STORE_NAME = 'state';
const STATE_KEY = 'collection';

interface PersistedState {
  albums: Album[];
  cards: CardEntry[];
  settings: {
    currency: Currency;
    language: CardLanguage;
    geminiApiKey: string;
  };
}

function defaultState(): PersistedState {
  const now = new Date().toISOString();
  return {
    settings: { currency: 'EUR', language: 'it', geminiApiKey: '' },
    albums: [
      {
        id: 'album-main',
        name: 'Collezione Principale',
        description: 'Il mio raccoglitore personale',
        theme: 'crimson',
        createdAt: now,
      },
      {
        id: 'album-vintage',
        name: 'Vintage & Rare',
        description: 'Holo, 1ª Edizione e carte speciali',
        theme: 'sapphire',
        createdAt: now,
      },
    ],
    cards: [],
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadBrowserState(): Promise<PersistedState> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(STATE_KEY);
      req.onsuccess = () => {
        const val = req.result as PersistedState | undefined;
        if (!val || !Array.isArray(val.albums) || val.albums.length === 0) {
          resolve(defaultState());
        } else {
          resolve({
            albums: val.albums,
            cards: Array.isArray(val.cards) ? val.cards : [],
            settings: {
              currency: val.settings?.currency || 'EUR',
              language: val.settings?.language || 'it',
              geminiApiKey: val.settings?.geminiApiKey || '',
            },
          });
        }
      };
      req.onerror = () => resolve(defaultState());
    });
  } catch {
    return defaultState();
  }
}

export async function saveBrowserState(state: PersistedState): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(state, STATE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function sanitizeBrowserSettings(s: PersistedState['settings']): AppSettings {
  return {
    currency: s.currency || 'EUR',
    language: s.language || 'it',
    hasGeminiKey: Boolean(s.geminiApiKey),
  };
}

/**
 * Compresses an uploaded real card photo into a crisp data URL (max 1000px height)
 * so hundreds of real card photos fit comfortably inside browser IndexedDB.
 */
export async function compressPhotoToDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });

    const MAX_DIM = 1100;
    let { naturalWidth: w, naturalHeight: h } = img;
    if (w > MAX_DIM || h > MAX_DIM) {
      const ratio = Math.min(MAX_DIM / w, MAX_DIM / h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, w, h);
    }
    return canvas.toDataURL('image/jpeg', 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function makeClientId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
