import { searchCards } from './tcgdex.js';

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

export async function recognizeCardWithGemini({ buffer, mimeType, apiKey, defaultLang = 'it' }) {
  if (!apiKey) {
    return null;
  }

  const base64Data = buffer.toString('base64');

  const prompt = `Sei un esperto certificatore di carte collezionabili Pokémon TCG.
Analizza attentamente la foto di questa carta Pokémon e restituisci SOLO un JSON valido con questi campi:
{
  "name": "Nome esatto della carta così come stampato in alto (es. Charizard V, Pikachu, Umbreon VMAX)",
  "englishName": "Nome equivalente in inglese della carta (es. Charizard V)",
  "localId": "Numero della carta prima della barra, senza zeri superflui se standard (es. 154 da 154/172, oppure TG05, SV049, GG44)",
  "setTotal": "Numero totale del set dopo la barra se visibile (es. 172), altrimenti null",
  "setName": "Nome dell'edizione/set Pokémon dedotto dal simbolo o dal codice set in basso a sinistra (es. Astri Lucenti, 151, Base Set, Evoluzioni Eteree)",
  "language": "Codice lingua rilevata tra: it, en, ja, fr, de, es",
  "variant": "Una tra: normal, holo, reverse, firstEdition",
  "estimatedCondition": "Una tra: Mint, NM, EX, GD, LP, PL",
  "hp": "Punti salute numerici se leggibili, altrimenti null",
  "confidence": "Numero da 0 a 1 sulla certezza del riconoscimento",
  "notes": "Breve nota in italiano su cosa hai riconosciuto (es. simbolo set, 1a edizione, olografia)"
}
Se non riesci a leggere un campo metti stringa vuota o null. Non inventare numeri di carta non presenti.`;

  const res = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: mimeType || 'image/jpeg',
                data: base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini Vision error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const json = await res.json();
  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!rawText) {
    throw new Error('Risposta vuota da Gemini Vision');
  }

  let extracted;
  try {
    extracted = JSON.parse(rawText);
  } catch {
    const match = rawText.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('Impossibile decodificare JSON da Gemini Vision');
    extracted = JSON.parse(match[0]);
  }

  const detectedLang = ['it', 'en', 'ja', 'fr', 'de', 'es'].includes(extracted.language)
    ? extracted.language
    : defaultLang;

  // Search TCGdex using extracted name + localId + setName
  let matches = await searchCards({
    query: extracted.name || extracted.englishName || '',
    localId: extracted.localId || '',
    setName: extracted.setName || '',
    lang: detectedLang,
    limit: 10,
  });

  // Fallback to English name if localized search returned empty
  if (matches.length === 0 && extracted.englishName && extracted.englishName !== extracted.name) {
    matches = await searchCards({
      query: extracted.englishName,
      localId: extracted.localId || '',
      setName: extracted.setName || '',
      lang: 'en',
      limit: 10,
    });
  }

  return {
    engine: 'gemini-vision',
    extracted,
    matches,
  };
}
