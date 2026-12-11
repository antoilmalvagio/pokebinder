import { jsonResponse } from './_util.js';

export async function onRequestGet({ env }) {
  const hasDb = Boolean(env && env.DB);
  return jsonResponse({
    cloudAvailable: hasDb,
    provider: 'cloudflare-d1',
  });
}
