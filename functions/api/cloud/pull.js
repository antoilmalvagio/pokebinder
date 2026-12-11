import { deriveVaultId, jsonResponse } from './_util.js';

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

  try {
    const [vaultRow, albumRows, cardRows] = await Promise.all([
      env.DB.prepare('SELECT settings_json, updated_at FROM vaults WHERE vault_id = ?')
        .bind(vaultId)
        .first(),
      env.DB.prepare('SELECT data_json FROM albums WHERE vault_id = ? ORDER BY updated_at ASC')
        .bind(vaultId)
        .all(),
      env.DB.prepare('SELECT data_json FROM cards WHERE vault_id = ? ORDER BY updated_at DESC')
        .bind(vaultId)
        .all(),
    ]);

    if (!vaultRow) {
      return jsonResponse({
        exists: false,
        updatedAt: null,
        settings: null,
        albums: [],
        cards: [],
      });
    }

    const settings = JSON.parse(vaultRow.settings_json || '{}');
    const albums = (albumRows.results || []).map((r) => JSON.parse(r.data_json));
    const cards = (cardRows.results || []).map((r) => JSON.parse(r.data_json));

    return jsonResponse({
      exists: true,
      updatedAt: vaultRow.updated_at,
      settings,
      albums,
      cards,
    });
  } catch (err) {
    return jsonResponse({ error: err?.message || 'Errore lettura Cloudflare D1.' }, 500);
  }
}
