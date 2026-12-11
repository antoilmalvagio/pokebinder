import { deriveVaultId, jsonResponse, sanitizeCloudSettings } from './_util.js';

async function runBatched(db, statements, chunkSize = 35) {
  for (let i = 0; i < statements.length; i += chunkSize) {
    await db.batch(statements.slice(i, i + chunkSize));
  }
}

export async function onRequestPost({ request, env }) {
  if (!env?.DB) {
    return jsonResponse({ error: 'Database Cloudflare D1 non configurato.' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Payload JSON non valido.' }, 400);
  }

  const vaultId = await deriveVaultId(body?.syncCode);
  if (!vaultId) {
    return jsonResponse({ error: 'Il codice di sincronizzazione deve avere almeno 8 caratteri.' }, 400);
  }

  const albums = Array.isArray(body?.albums) ? body.albums : [];
  const cards = Array.isArray(body?.cards) ? body.cards : [];
  const settings = sanitizeCloudSettings(body?.settings);
  const mode = body?.mode === 'upsert' ? 'upsert' : 'replace';
  const now = new Date().toISOString();

  try {
    // Upsert vault record
    await env.DB.prepare(
      `INSERT INTO vaults (vault_id, settings_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(vault_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at`
    )
      .bind(vaultId, JSON.stringify(settings), now)
      .run();

    // In replace mode, prune deleted albums & cards that no longer exist in the current state
    if (mode === 'replace') {
      const existingAlbums = await env.DB.prepare('SELECT id FROM albums WHERE vault_id = ?')
        .bind(vaultId)
        .all();
      const keepAlbumIds = new Set(albums.map((a) => a.id));
      const deleteAlbumStmts = (existingAlbums.results || [])
        .filter((r) => !keepAlbumIds.has(r.id))
        .map((r) => env.DB.prepare('DELETE FROM albums WHERE vault_id = ? AND id = ?').bind(vaultId, r.id));

      const existingCards = await env.DB.prepare('SELECT id FROM cards WHERE vault_id = ?')
        .bind(vaultId)
        .all();
      const keepCardIds = new Set(cards.map((c) => c.id));
      const deleteCardStmts = (existingCards.results || [])
        .filter((r) => !keepCardIds.has(r.id))
        .map((r) => env.DB.prepare('DELETE FROM cards WHERE vault_id = ? AND id = ?').bind(vaultId, r.id));

      if (deleteAlbumStmts.length > 0) await runBatched(env.DB, deleteAlbumStmts);
      if (deleteCardStmts.length > 0) await runBatched(env.DB, deleteCardStmts);
    }

    // Upsert albums
    if (albums.length > 0) {
      const albumStmts = albums.map((a) =>
        env.DB.prepare(
          `INSERT INTO albums (vault_id, id, data_json, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(vault_id, id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`
        ).bind(vaultId, a.id, JSON.stringify(a), a.createdAt || now)
      );
      await runBatched(env.DB, albumStmts);
    }

    // Upsert cards (1 row per card -> keeps each row well below D1's 1 MB row limit even with compressed photos!)
    if (cards.length > 0) {
      const cardStmts = cards.map((c) => {
        // Guard against oversized single-card photo (> 700 KB data URL)
        const safeCard =
          typeof c.photoUrl === 'string' && c.photoUrl.length > 700_000
            ? { ...c, photoUrl: '' }
            : c;
        return env.DB.prepare(
          `INSERT INTO cards (vault_id, id, data_json, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(vault_id, id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`
        ).bind(vaultId, c.id, JSON.stringify(safeCard), c.createdAt || now);
      });
      await runBatched(env.DB, cardStmts, 15);
    }

    return jsonResponse({
      ok: true,
      updatedAt: now,
      albumCount: albums.length,
      cardCount: cards.length,
    });
  } catch (err) {
    return jsonResponse({ error: err?.message || 'Errore salvataggio Cloudflare D1.' }, 500);
  }
}
