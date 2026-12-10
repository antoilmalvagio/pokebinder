# PokéBinder

**PokéBinder** è un'app web/PWA locale per collezionisti di carte Pokémon TCG ispirata alla cura tattile di *Pokémon TCG Pocket*:

- **Album Virtuale 3×3 con le Tue Foto Reali:** carica o scatta la foto della tua carta e mostrala direttamente nelle tasche incassate del raccoglitore (con switch rapido tra *Le Tue Foto* e *Scansioni HD ufficiali*).
- **Riconoscimento Carta dalla Foto (Nome, Edizione e Numero):**
  - Funziona subito **gratis senza API key** tramite **OCR locale nel browser** (`Tesseract.js`) + ricerca su **TCGdex**.
  - Supporta opzionalmente **Gemini Vision AI** (configurabile dalle Impostazioni con chiave gratuita Google AI Studio) per riconoscimento istantaneo ad altissima precisione.
- **Prezzi Live Cardmarket (EUR) & TCGplayer (USD):** integrati nativamente tramite **TCGdex API v2** (supporto Italiano, Inglese, Giapponese e altri).
- **Showroom 3D Interattivo:** inclina le tue carte in 3D con riflesso di luce dinamico, confronta la tua foto con la scansione ufficiale e monitora valore e guadagno/perdita.
- **Modalità Chiara (Perla) & Modalità Scura (Velluto):** pensate per far risaltare le foto reali delle tue carte.
- **Accesso da Smartphone via Wi-Fi:** apri l'URL LAN mostrato nelle Impostazioni dal telefono per fotografare le carte direttamente nel raccoglitore sul PC.

## Avvio rapido

```bash
npm install
npm run dev
```

- Frontend: `http://localhost:5173`
- API locale: `http://localhost:3001`

### Build di produzione

```bash
npm run build
npm start
```

L'app in produzione gira su `http://localhost:3001` (servendo sia il frontend compilato che le API e le foto salvate in `data/uploads/`).
