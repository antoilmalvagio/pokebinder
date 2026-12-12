import express from 'express';
import cors from 'cors';
import multer from 'multer';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadDb, saveDb, newId, removeUploadFile, UPLOADS_DIR } from './db.js';
import { searchCards, getCardDetail, computeCardPrices, getStarterDemoCards } from './tcgdex.js';
import { recognizeCardWithGemini } from './vision.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(UPLOADS_DIR));

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '.jpg').toLowerCase() || '.jpg';
    const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.avif'].includes(ext) ? ext : '.jpg';
    cb(null, `card-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`);
  },
});

const imageFileFilter = (_req, file, cb) => {
  if (file.mimetype && file.mimetype.startsWith('image/')) {
    cb(null, true);
  } else {
    cb(new Error('Sono ammessi solo file immagine (JPG, PNG, WebP, HEIC).'));
  }
};

const uploadDisk = multer({
  storage: diskStorage,
  fileFilter: imageFileFilter,
  limits: { fileSize: 15 * 1024 * 1024 },
});

const uploadMem = multer({
  storage: multer.memoryStorage(),
  fileFilter: imageFileFilter,
  limits: { fileSize: 15 * 1024 * 1024 },
});

function getLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push(`http://${iface.address}:${port}`);
      }
    }
  }
  return urls;
}

function sanitizeSettingsForClient(settings) {
  return {
    currency: settings.currency || 'EUR',
    language: settings.language || 'it',
    hasGeminiKey: Boolean(settings.geminiApiKey || process.env.GEMINI_API_KEY),
  };
}

// ---------- System & Info ----------
app.get('/api/info', (_req, res) => {
  const db = loadDb();
  const isProd = process.env.NODE_ENV === 'production';
  res.json({
    app: 'PokéBinder',
    version: '1.0.0',
    lanUrls: getLanUrls(isProd ? PORT : 5173),
    settings: sanitizeSettingsForClient(db.settings),
  });
});

// ---------- Collection & Settings ----------
app.get('/api/collection', (_req, res) => {
  const db = loadDb();
  res.json({
    albums: db.albums,
    cards: db.cards,
    settings: sanitizeSettingsForClient(db.settings),
  });
});

app.patch('/api/settings', (req, res) => {
  const db = loadDb();
  const { currency, language, geminiApiKey } = req.body || {};
  if (currency === 'EUR' || currency === 'USD') db.settings.currency = currency;
  if (['it', 'en', 'ja', 'fr', 'de', 'es'].includes(language)) db.settings.language = language;
  if (typeof geminiApiKey === 'string') db.settings.geminiApiKey = geminiApiKey.trim();
  saveDb(db);
  res.json({ settings: sanitizeSettingsForClient(db.settings) });
});

// ---------- Albums ----------
app.post('/api/albums', (req, res) => {
  const db = loadDb();
  const { name, description = '', theme = 'crimson' } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Inserisci un nome per il raccoglitore.' });
  }
  const album = {
    id: newId('album'),
    name: String(name).trim(),
    description: String(description).trim(),
    theme: ['crimson', 'sapphire', 'cream', 'emerald', 'obsidian'].includes(theme) ? theme : 'crimson',
    createdAt: new Date().toISOString(),
  };
  db.albums.push(album);
  saveDb(db);
  res.status(201).json(album);
});

app.patch('/api/albums/:id', (req, res) => {
  const db = loadDb();
  const album = db.albums.find((a) => a.id === req.params.id);
  if (!album) return res.status(404).json({ error: 'Raccoglitore non trovato.' });

  const { name, description, theme } = req.body || {};
  if (typeof name === 'string' && name.trim()) album.name = name.trim();
  if (typeof description === 'string') album.description = description.trim();
  if (['crimson', 'sapphire', 'cream', 'emerald', 'obsidian'].includes(theme)) album.theme = theme;
  saveDb(db);
  res.json(album);
});

app.delete('/api/albums/:id', (req, res) => {
  const db = loadDb();
  if (db.albums.length <= 1) {
    return res.status(400).json({ error: 'Deve rimanere almeno un raccoglitore.' });
  }
  const idx = db.albums.findIndex((a) => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Raccoglitore non trovato.' });

  const fallbackAlbumId = db.albums.find((a) => a.id !== req.params.id).id;
  db.cards.forEach((c) => {
    if (c.albumId === req.params.id) c.albumId = fallbackAlbumId;
  });
  db.albums.splice(idx, 1);
  saveDb(db);
  res.json({ ok: true, reassignedTo: fallbackAlbumId });
});

// ---------- Cards ----------
app.post('/api/cards', uploadDisk.single('photo'), (req, res) => {
  const db = loadDb();
  const body = req.body || {};

  let pricing = null;
  if (body.pricing) {
    try {
      pricing = typeof body.pricing === 'string' ? JSON.parse(body.pricing) : body.pricing;
    } catch {
      pricing = null;
    }
  }

  let types = [];
  if (body.types) {
    try {
      types = typeof body.types === 'string' ? JSON.parse(body.types) : body.types;
    } catch {
      types = [];
    }
  }

  const albumExists = db.albums.some((a) => a.id === body.albumId);
  const albumId = albumExists ? body.albumId : db.albums[0].id;
  const variant = ['normal', 'holo', 'reverse', 'firstEdition'].includes(body.variant) ? body.variant : 'normal';

  const normalizedPricing =
    pricing && (pricing.cardmarket || pricing.tcgplayer)
      ? computeCardPrices(
          { cardmarket: pricing.cardmarket, tcgplayer: pricing.tcgplayer },
          variant
        )
      : pricing || { eur: null, usd: null, cardmarket: null, tcgplayer: null };

  const card = {
    id: newId('card'),
    albumId,
    tcgdexId: body.tcgdexId || '',
    name: String(body.name || 'Carta Pokémon').trim(),
    setName: String(body.setName || 'Edizione sconosciuta').trim(),
    setId: body.setId || '',
    localId: String(body.localId || '').trim(),
    setTotal: body.setTotal ? Number(body.setTotal) : null,
    rarity: body.rarity || '',
    types: Array.isArray(types) ? types : [],
    language: body.language || db.settings.language || 'it',
    variant,
    condition: body.condition || 'NM',
    grade: body.grade ? String(body.grade).trim() : '',
    quantity: Math.max(1, Number(body.quantity) || 1),
    purchasePrice: body.purchasePrice !== undefined && body.purchasePrice !== '' ? Number(body.purchasePrice) : null,
    customPrice:
      body.customPrice !== undefined && body.customPrice !== '' && !Number.isNaN(Number(String(body.customPrice).replace(',', '.')))
        ? Number(String(body.customPrice).replace(',', '.'))
        : null,
    notes: String(body.notes || '').trim(),
    photoUrl: req.file ? `/uploads/${req.file.filename}` : body.photoUrl || '',
    officialImage: body.officialImage || '',
    pricing: normalizedPricing,
    priceUpdatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };

  db.cards.unshift(card);
  saveDb(db);
  res.status(201).json(card);
});

app.patch('/api/cards/:id', uploadDisk.single('photo'), (req, res) => {
  const db = loadDb();
  const card = db.cards.find((c) => c.id === req.params.id);
  if (!card) return res.status(404).json({ error: 'Carta non trovata.' });

  const body = req.body || {};
  if (typeof body.name === 'string' && body.name.trim()) card.name = body.name.trim();
  if (typeof body.setName === 'string') card.setName = body.setName.trim();
  if (typeof body.localId === 'string') card.localId = body.localId.trim();
  if (typeof body.albumId === 'string' && db.albums.some((a) => a.id === body.albumId)) {
    card.albumId = body.albumId;
  }
  if (['normal', 'holo', 'reverse', 'firstEdition'].includes(body.variant)) {
    card.variant = body.variant;
    if (card.pricing?.cardmarket || card.pricing?.tcgplayer) {
      card.pricing = computeCardPrices(
        { cardmarket: card.pricing.cardmarket, tcgplayer: card.pricing.tcgplayer },
        card.variant
      );
    }
  }
  if (typeof body.condition === 'string') card.condition = body.condition;
  if (typeof body.grade === 'string') card.grade = body.grade.trim();
  if (typeof body.language === 'string') card.language = body.language;
  if (body.quantity !== undefined) card.quantity = Math.max(1, Number(body.quantity) || 1);
  if (body.purchasePrice !== undefined) {
    card.purchasePrice = body.purchasePrice === '' || body.purchasePrice === null ? null : Number(body.purchasePrice);
  }
  if (body.customPrice !== undefined) {
    card.customPrice =
      body.customPrice === '' || body.customPrice === null
        ? null
        : Number(String(body.customPrice).replace(',', '.'));
  }
  if (typeof body.notes === 'string') card.notes = body.notes.trim();

  if (req.file) {
    removeUploadFile(card.photoUrl);
    card.photoUrl = `/uploads/${req.file.filename}`;
  } else if (body.removePhoto === 'true' || body.removePhoto === true) {
    removeUploadFile(card.photoUrl);
    card.photoUrl = '';
  }

  saveDb(db);
  res.json(card);
});

app.delete('/api/cards/:id', (req, res) => {
  const db = loadDb();
  const idx = db.cards.findIndex((c) => c.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Carta non trovata.' });

  const [removed] = db.cards.splice(idx, 1);
  removeUploadFile(removed.photoUrl);
  saveDb(db);
  res.json({ ok: true });
});

// ---------- Live TCGdex Search & Price Refresh ----------
app.get('/api/tcg/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const localId = String(req.query.localId || '').trim();
    const setName = String(req.query.setName || '').trim();
    const lang = String(req.query.lang || 'it').trim();
    if (!q && !localId) {
      return res.json({ results: [] });
    }
    const results = await searchCards({ query: q, localId, setName, lang, limit: 12 });
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Errore ricerca TCGdex' });
  }
});

app.get('/api/tcg/card/:lang/:id', async (req, res) => {
  try {
    const card = await getCardDetail(req.params.id, req.params.lang);
    if (!card) return res.status(404).json({ error: 'Carta non trovata su TCGdex.' });
    res.json(card);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cards/:id/refresh-price', async (req, res) => {
  try {
    const db = loadDb();
    const card = db.cards.find((c) => c.id === req.params.id);
    if (!card) return res.status(404).json({ error: 'Carta non trovata.' });
    if (!card.tcgdexId) return res.status(400).json({ error: 'Carta non collegata al catalogo TCGdex.' });

    const fresh = await getCardDetail(card.tcgdexId, card.language || 'it');
    if (!fresh) return res.status(404).json({ error: 'Dati prezzi non disponibili su TCGdex.' });

    card.pricing = computeCardPrices(
      { cardmarket: fresh.pricing.cardmarket, tcgplayer: fresh.pricing.tcgplayer },
      card.variant || 'normal'
    );
    if (!card.officialImage && fresh.officialImage) card.officialImage = fresh.officialImage;
    card.priceUpdatedAt = new Date().toISOString();
    saveDb(db);
    res.json(card);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/prices/refresh-all', async (_req, res) => {
  try {
    const db = loadDb();
    const linked = db.cards.filter((c) => Boolean(c.tcgdexId));
    let updated = 0;

    // Bounded concurrency (5 requests at a time) for fast yet polite refreshes
    const BATCH_SIZE = 5;
    for (let i = 0; i < linked.length; i += BATCH_SIZE) {
      const batch = linked.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (card) => {
          const fresh = await getCardDetail(card.tcgdexId, card.language || 'it');
          if (fresh) {
            card.pricing = computeCardPrices(
              { cardmarket: fresh.pricing.cardmarket, tcgplayer: fresh.pricing.tcgplayer },
              card.variant || 'normal'
            );
            card.priceUpdatedAt = new Date().toISOString();
            updated += 1;
          }
        })
      );
    }

    saveDb(db);
    res.json({ updated, cards: db.cards });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- AI Vision Recognition (Optional Gemini API) ----------
app.post('/api/recognize', uploadMem.single('photo'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Carica una foto della carta.' });
    }
    const db = loadDb();
    const apiKey = db.settings.geminiApiKey || process.env.GEMINI_API_KEY || '';
    if (!apiKey) {
      return res.json({
        engine: 'local-ocr-fallback',
        message: 'Nessuna Gemini API Key configurata: uso il riconoscimento OCR locale nel browser.',
      });
    }

    const result = await recognizeCardWithGemini({
      buffer: req.file.buffer,
      mimeType: req.file.mimetype,
      apiKey,
      defaultLang: req.body?.language || db.settings.language || 'it',
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Errore durante il riconoscimento AI.' });
  }
});

// ---------- Starter Demo Cards (live from TCGdex) ----------
app.post('/api/demo/seed', async (req, res) => {
  try {
    const db = loadDb();
    const targetAlbumId =
      req.body?.albumId && db.albums.some((a) => a.id === req.body.albumId)
        ? req.body.albumId
        : db.albums[0].id;

    const demos = await getStarterDemoCards(db.settings.language || 'it');
    const added = [];
    for (const d of demos) {
      const card = {
        id: newId('card'),
        albumId: targetAlbumId,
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
      };
      db.cards.push(card);
      added.push(card);
    }
    saveDb(db);
    res.status(201).json({ added, cards: db.cards });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------- Backup Export / Import ----------
app.get('/api/backup/export', (_req, res) => {
  const db = loadDb();
  const safeExport = {
    ...db,
    settings: sanitizeSettingsForClient(db.settings),
    exportedAt: new Date().toISOString(),
  };
  res.setHeader('Content-Disposition', 'attachment; filename="pokebinder-backup.json"');
  res.json(safeExport);
});

app.post('/api/backup/import', (req, res) => {
  const payload = req.body;
  if (!payload || !Array.isArray(payload.albums) || !Array.isArray(payload.cards)) {
    return res.status(400).json({ error: 'File di backup non valido.' });
  }
  const current = loadDb();
  const merged = {
    version: 1,
    settings: {
      ...current.settings,
      currency: payload.settings?.currency === 'USD' ? 'USD' : 'EUR',
      language: payload.settings?.language || current.settings.language,
    },
    albums: payload.albums.length > 0 ? payload.albums : current.albums,
    cards: payload.cards,
  };
  saveDb(merged);
  res.json({ albums: merged.albums, cards: merged.cards, settings: sanitizeSettingsForClient(merged.settings) });
});

// ---------- JSON Error Handler (Multer & API errors) ----------
app.use((err, _req, res, _next) => {
  if (err) {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'La foto supera il limite massimo di 15 MB.'
        : err.message || 'Errore nella richiesta.';
    return res.status(status).json({ error: message });
  }
});

// ---------- Serve Frontend in Production ----------
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`PokéBinder API attiva su http://localhost:${PORT}`);
  const lans = getLanUrls(PORT);
  if (lans.length > 0) {
    console.log(`Rete locale (smartphone Wi-Fi): ${lans.join(', ')}`);
  }
});
