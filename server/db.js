import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = path.resolve(__dirname, '..', 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'collection.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function defaultData() {
  const now = new Date().toISOString();
  return {
    version: 1,
    settings: {
      currency: 'EUR',
      language: 'it',
      geminiApiKey: '',
    },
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

export function loadDb() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      const initial = defaultData();
      saveDb(initial);
      return initial;
    }
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      version: parsed.version ?? 1,
      settings: {
        currency: 'EUR',
        language: 'it',
        geminiApiKey: '',
        ...(parsed.settings || {}),
      },
      albums: Array.isArray(parsed.albums) && parsed.albums.length > 0 ? parsed.albums : defaultData().albums,
      cards: Array.isArray(parsed.cards) ? parsed.cards : [],
    };
  } catch (err) {
    console.error('[db] Failed to load collection.json, recreating default:', err.message);
    const initial = defaultData();
    saveDb(initial);
    return initial;
  }
}

export function saveDb(data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${DB_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function newId(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

export function removeUploadFile(photoUrl) {
  if (!photoUrl || typeof photoUrl !== 'string' || !photoUrl.startsWith('/uploads/')) {
    return;
  }
  const filename = path.basename(photoUrl);
  const fullPath = path.join(UPLOADS_DIR, filename);
  try {
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
  } catch {
    // Non-fatal cleanup failure
  }
}
