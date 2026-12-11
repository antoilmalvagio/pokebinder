export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function normalizeSyncCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

export async function deriveVaultId(rawCode) {
  const clean = normalizeSyncCode(rawCode);
  if (clean.length < 8) {
    return null;
  }
  const bytes = new TextEncoder().encode(`pokebinder-v1:${clean}`);
  const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `sync:${hex}`;
}

export function sanitizeCloudSettings(settings) {
  return {
    currency: settings?.currency === 'USD' ? 'USD' : 'EUR',
    language: ['it', 'en', 'ja', 'fr', 'de', 'es'].includes(settings?.language)
      ? settings.language
      : 'it',
  };
}
