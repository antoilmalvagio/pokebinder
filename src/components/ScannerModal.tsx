import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Loader2,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  Album,
  CardCondition,
  CardEntry,
  CardLanguage,
  CardVariant,
  Currency,
  TcgSearchResult,
} from '../types';
import { CONDITION_LABELS, formatMoney, LANGUAGE_LABELS, VARIANT_LABELS } from '../utils/format';

interface ScannerModalProps {
  albums: Album[];
  defaultAlbumId: string;
  defaultLanguage: CardLanguage;
  currency: Currency;
  hasGeminiKey: boolean;
  onClose: () => void;
  onCardAdded: (card: CardEntry) => void;
}

export function ScannerModal({
  albums,
  defaultAlbumId,
  defaultLanguage,
  currency,
  hasGeminiKey,
  onClose,
  onCardAdded,
}: ScannerModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string>('');
  const [dragging, setDragging] = useState(false);

  const [recognizing, setRecognizing] = useState(false);
  const [recognitionStatus, setRecognitionStatus] = useState('');
  const [recognitionNote, setRecognitionNote] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchNumber, setSearchNumber] = useState('');
  const [searchLang, setSearchLang] = useState<CardLanguage>(defaultLanguage);
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<TcgSearchResult[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<TcgSearchResult | null>(null);

  // Manual fallback / editable fields
  const [manualName, setManualName] = useState('');
  const [manualSet, setManualSet] = useState('');
  const [manualLocalId, setManualLocalId] = useState('');

  const [albumId, setAlbumId] = useState(defaultAlbumId);
  const [variant, setVariant] = useState<CardVariant>('normal');
  const [condition, setCondition] = useState<CardCondition>('NM');
  const [quantity, setQuantity] = useState(1);
  const [purchasePrice, setPurchasePrice] = useState('');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Clean up object URL on unmount or file change
  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  const selectCandidate = (item: TcgSearchResult) => {
    setSelectedMatch(item);
    setManualName(item.name);
    setManualSet(item.setName);
    setManualLocalId(item.localId);
    if (item.variants?.holo && !item.variants?.normal) {
      setVariant('holo');
    }
  };

  const runSearch = async (q: string, num: string, lang: CardLanguage) => {
    if (!q.trim() && !num.trim()) return;
    setSearching(true);
    setError('');
    try {
      const res = await api.searchTcg({ q: q.trim(), localId: num.trim(), lang });
      setMatches(res.results);
      if (res.results.length > 0) {
        selectCandidate(res.results[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore nella ricerca su TCGdex');
    } finally {
      setSearching(false);
    }
  };

  const handlePhotoSelected = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('Seleziona un file immagine valido (JPG, PNG, WebP).');
      return;
    }

    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    const nextUrl = URL.createObjectURL(file);
    setPhotoFile(file);
    setPhotoPreviewUrl(nextUrl);
    setError('');
    setRecognitionNote('');
    setRecognizing(true);

    try {
      // 1. Try server-side Gemini Vision if configured
      if (hasGeminiKey) {
        setRecognitionStatus('Riconoscimento AI Vision in corso...');
        const aiRes = await api.recognizePhoto(file, searchLang);
        if (aiRes.engine === 'gemini-vision' && aiRes.extracted) {
          const ex = aiRes.extracted;
          if (ex.name) {
            setSearchQuery(ex.name);
            setManualName(ex.name);
          }
          if (ex.localId) {
            setSearchNumber(String(ex.localId));
            setManualLocalId(String(ex.localId));
          }
          if (ex.setName) setManualSet(ex.setName);
          if (ex.language) setSearchLang(ex.language);
          if (ex.variant) setVariant(ex.variant);
          if (ex.estimatedCondition) setCondition(ex.estimatedCondition);
          if (ex.notes) setRecognitionNote(ex.notes);

          const found = aiRes.matches || [];
          setMatches(found);
          if (found.length > 0) {
            selectCandidate(found[0]);
            setRecognitionStatus('Carta riconosciuta con AI Vision');
          } else {
            setRecognitionStatus('Dati letti da AI — affina la ricerca qui sotto se necessario');
          }
          return;
        }
      }

      // 2. Local free browser OCR fallback (lazy-loaded on demand for fast initial load)
      setRecognitionStatus('Lettura nome e numero dalla foto (OCR locale)...');
      const { runLocalCardOcr } = await import('../utils/ocr');
      const ocr = await runLocalCardOcr(file, (pct) => {
        setRecognitionStatus(`Analisi foto in corso... ${pct}%`);
      });

      if (ocr.guessedName || ocr.guessedNumber) {
        setSearchQuery(ocr.guessedName);
        setSearchNumber(ocr.guessedNumber);
        setManualName(ocr.guessedName);
        setManualLocalId(ocr.guessedNumber);
        setRecognitionStatus('Ricerca corrispondenze e prezzi su TCGdex...');
        await runSearch(ocr.guessedName, ocr.guessedNumber, searchLang);
        setRecognitionNote(
          `OCR rilevato: ${ocr.guessedName || '—'}${ocr.guessedNumber ? ` · #${ocr.guessedNumber}` : ''}`
        );
        setRecognitionStatus('Controlla il match suggerito o affina la ricerca');
      } else {
        setRecognitionStatus('Foto caricata! Scrivi il nome o il numero per collegare il prezzo.');
      }
    } catch (err) {
      setRecognitionStatus('Foto pronta — cerca il nome della carta qui sotto');
      setError(err instanceof Error ? err.message : 'Errore analisi foto');
    } finally {
      setRecognizing(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalName = (selectedMatch?.name || manualName || searchQuery).trim();
    if (!finalName) {
      setError('Inserisci o seleziona almeno il nome della carta.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const fd = new FormData();
      if (photoFile) fd.append('photo', photoFile);
      fd.append('albumId', albumId);
      fd.append('name', finalName);
      fd.append('setName', selectedMatch?.setName || manualSet || 'Edizione personalizzata');
      fd.append('setId', selectedMatch?.setId || '');
      fd.append('tcgdexId', selectedMatch?.tcgdexId || '');
      fd.append('localId', selectedMatch?.localId || manualLocalId || searchNumber || '');
      if (selectedMatch?.setTotal) fd.append('setTotal', String(selectedMatch.setTotal));
      fd.append('rarity', selectedMatch?.rarity || '');
      fd.append('types', JSON.stringify(selectedMatch?.types || []));
      fd.append('officialImage', selectedMatch?.officialImage || '');
      if (selectedMatch?.pricing) fd.append('pricing', JSON.stringify(selectedMatch.pricing));
      fd.append('language', searchLang);
      fd.append('variant', variant);
      fd.append('condition', condition);
      fd.append('quantity', String(quantity));
      if (purchasePrice.trim() !== '') fd.append('purchasePrice', purchasePrice.trim());
      fd.append('notes', notes.trim());

      const created = await api.addCard(fd);
      onCardAdded(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossibile salvare la carta.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      style={{ background: 'var(--modal-backdrop)', backdropFilter: 'blur(8px)' }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="binder-sheet w-full max-w-4xl rounded-3xl overflow-hidden my-auto max-h-[92vh] flex flex-col"
      >
        {/* Header */}
        <div
          className="px-5 sm:px-6 py-4 flex items-center justify-between border-b shrink-0"
          style={{ borderColor: 'var(--divider)' }}
        >
          <div>
            <h2 className="font-display text-lg font-extrabold">Aggiungi Carta all’Album</h2>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Carica la foto della tua carta: anteprima reale nella tasca + riconoscimento automatico e prezzo Cardmarket
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            className="soft-pill soft-pill-interactive w-9 h-9 rounded-full flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <form onSubmit={handleSave} className="overflow-y-auto p-5 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            {/* LEFT COLUMN: Real Card Photo Preview & Uploader */}
            <div className="md:col-span-5 space-y-3">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) handlePhotoSelected(dropped);
                }}
                className={`pocket-recess rounded-3xl p-3 transition-all ${
                  dragging ? 'ring-2 ring-blue-500' : ''
                }`}
              >
                <div className="aspect-[5/7] rounded-2xl overflow-hidden relative flex flex-col items-center justify-center bg-black/5 dark:bg-black/25">
                  {photoPreviewUrl ? (
                    <>
                      <img
                        src={photoPreviewUrl}
                        alt="Anteprima foto della tua carta"
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-black/60 text-white backdrop-blur-sm">
                        Anteprima Foto Reale
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
                          setPhotoPreviewUrl('');
                          setPhotoFile(null);
                        }}
                        aria-label="Rimuovi foto"
                        className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/60 hover:bg-red-600 text-white flex items-center justify-center backdrop-blur-sm"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </>
                  ) : selectedMatch?.officialImage ? (
                    <>
                      <img
                        src={selectedMatch.officialImage}
                        alt={selectedMatch.name}
                        className="w-full h-full object-cover opacity-90"
                      />
                      <span className="absolute bottom-2.5 inset-x-3 text-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-black/60 text-white backdrop-blur-sm">
                        Scansione ufficiale — puoi comunque caricare la tua foto
                      </span>
                    </>
                  ) : (
                    <div className="p-6 text-center space-y-2.5">
                      <div className="soft-pill w-14 h-14 mx-auto rounded-full flex items-center justify-center">
                        <Camera className="w-6 h-6 text-rose-500" />
                      </div>
                      <div className="font-display font-bold text-sm">
                        Trascina qui la foto della carta
                      </div>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        Oppure scatta con la fotocamera o scegli dalla galleria. Verrà mostrata come anteprima nell’album.
                      </p>
                    </div>
                  )}

                  {recognizing && (
                    <div className="absolute inset-0 bg-black/55 backdrop-blur-sm flex flex-col items-center justify-center gap-2 text-white p-4 text-center">
                      <Loader2 className="w-7 h-7 animate-spin" />
                      <span className="text-xs font-semibold">{recognitionStatus}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Upload / Camera Buttons */}
              <div className="grid grid-cols-2 gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handlePhotoSelected(f);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handlePhotoSelected(f);
                    e.target.value = '';
                  }}
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="soft-pill soft-pill-interactive py-2.5 px-3 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{photoFile ? 'Cambia Foto' : 'Carica Foto'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="soft-btn-crimson py-2.5 px-3 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Fotocamera</span>
                </button>
              </div>

              {(recognitionStatus || recognitionNote) && !recognizing && (
                <div
                  className="soft-pill rounded-2xl px-3.5 py-2.5 text-xs space-y-0.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-main)' }}>
                    <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>{recognitionStatus}</span>
                  </div>
                  {recognitionNote && <p className="text-[11px]">{recognitionNote}</p>}
                </div>
              )}
            </div>

            {/* RIGHT COLUMN: TCGdex Identification, Match Selection & Details */}
            <div className="md:col-span-7 space-y-4">
              {/* Search & Recognition Controls */}
              <div className="space-y-2">
                <label className="block text-xs font-bold" style={{ color: 'var(--text-muted)' }}>
                  Identifica Carta &amp; Prezzo Live (TCGdex / Cardmarket)
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      if (!selectedMatch) setManualName(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        runSearch(searchQuery, searchNumber, searchLang);
                      }
                    }}
                    placeholder="Nome (es. Charizard V, Pikachu)"
                    className="soft-input flex-1 min-w-[150px] px-3.5 py-2 rounded-full text-xs sm:text-sm"
                  />
                  <input
                    type="text"
                    value={searchNumber}
                    onChange={(e) => setSearchNumber(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        runSearch(searchQuery, searchNumber, searchLang);
                      }
                    }}
                    placeholder="N° (es. 154)"
                    className="soft-input w-24 px-3 py-2 rounded-full text-xs sm:text-sm font-mono"
                  />
                  <select
                    aria-label="Lingua catalogo"
                    value={searchLang}
                    onChange={(e) => setSearchLang(e.target.value as CardLanguage)}
                    className="soft-pill px-3 py-2 rounded-full text-xs font-semibold cursor-pointer"
                  >
                    {(Object.keys(LANGUAGE_LABELS) as CardLanguage[]).map((l) => (
                      <option key={l} value={l}>
                        {LANGUAGE_LABELS[l]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => runSearch(searchQuery, searchNumber, searchLang)}
                    disabled={searching}
                    className="soft-btn-primary px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                    <span>Cerca</span>
                  </button>
                </div>
              </div>

              {/* Visual Candidates Carousel/Grid */}
              {matches.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
                    <span className="font-semibold">Seleziona l’edizione esatta ({matches.length} trovate)</span>
                    {selectedMatch && (
                      <span className="font-bold" style={{ color: 'var(--accent-blue-from)' }}>
                        Selezionata: {selectedMatch.setName} #{selectedMatch.localId}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                    {matches.map((m) => {
                      const isSel = selectedMatch?.tcgdexId === m.tcgdexId;
                      const price = currency === 'USD' ? m.pricing.usd : m.pricing.eur;
                      return (
                        <button
                          key={m.tcgdexId}
                          type="button"
                          onClick={() => selectCandidate(m)}
                          className={`soft-pill p-2 rounded-2xl text-left flex items-center gap-2 transition ${
                            isSel ? 'ring-2 ring-blue-500' : 'opacity-85 hover:opacity-100'
                          }`}
                        >
                          <div className="w-10 h-14 rounded-lg overflow-hidden shrink-0 bg-black/10 relative">
                            {m.officialThumb || m.officialImage ? (
                              <img
                                src={m.officialThumb || m.officialImage}
                                alt={m.name}
                                className="w-full h-full object-cover"
                              />
                            ) : null}
                            {isSel && (
                              <span className="absolute inset-0 bg-blue-600/35 flex items-center justify-center text-white">
                                <Check className="w-4 h-4 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-bold truncate">{m.name}</div>
                            <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                              {m.setName}
                            </div>
                            <div className="flex items-center justify-between gap-1 mt-0.5">
                              <span className="font-mono text-[10px]" style={{ color: 'var(--text-subtle)' }}>
                                #{m.localId}
                              </span>
                              <span
                                className="text-[11px] font-extrabold tabular-nums"
                                style={{ color: 'var(--accent-blue-from)' }}
                              >
                                {formatMoney(price, currency)}
                              </span>
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Card Metadata & Collection Fields */}
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                    Nome Carta
                  </label>
                  <input
                    type="text"
                    required
                    value={selectedMatch ? selectedMatch.name : manualName}
                    onChange={(e) => {
                      setSelectedMatch(null);
                      setManualName(e.target.value);
                    }}
                    placeholder="Es. Charizard V"
                    className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                    Edizione / Set
                  </label>
                  <input
                    type="text"
                    value={selectedMatch ? selectedMatch.setName : manualSet}
                    onChange={(e) => {
                      setSelectedMatch(null);
                      setManualSet(e.target.value);
                    }}
                    placeholder="Es. Astri Lucenti"
                    className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                    Raccoglitore
                  </label>
                  <select
                    value={albumId}
                    onChange={(e) => setAlbumId(e.target.value)}
                    className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm"
                  >
                    {albums.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                    Variante
                  </label>
                  <select
                    value={variant}
                    onChange={(e) => setVariant(e.target.value as CardVariant)}
                    className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm"
                  >
                    {(Object.keys(VARIANT_LABELS) as CardVariant[]).map((v) => (
                      <option key={v} value={v}>
                        {VARIANT_LABELS[v]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                    Condizione
                  </label>
                  <select
                    value={condition}
                    onChange={(e) => setCondition(e.target.value as CardCondition)}
                    className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm"
                  >
                    {(Object.keys(CONDITION_LABELS) as CardCondition[]).map((c) => (
                      <option key={c} value={c}>
                        {CONDITION_LABELS[c]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                      Quantità
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      value={quantity}
                      onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                      className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                      Pagata ({currency})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={purchasePrice}
                      onChange={(e) => setPurchasePrice(e.target.value)}
                      placeholder="Opz."
                      className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm font-mono"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Note personali (opzionale)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Es. Trovata in bustina, gradazione PSA 9..."
                  className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm"
                />
              </div>

              {error && (
                <div className="rounded-2xl px-3.5 py-2.5 text-xs font-semibold bg-rose-500/10 text-rose-500 border border-rose-500/20">
                  {error}
                </div>
              )}
            </div>
          </div>

          {/* Footer Action Bar */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t"
            style={{ borderColor: 'var(--divider)' }}
          >
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {selectedMatch ? (
                <>
                  Valore rilevato:{' '}
                  <strong className="tabular-nums" style={{ color: 'var(--text-main)' }}>
                    {formatMoney(currency === 'USD' ? selectedMatch.pricing.usd : selectedMatch.pricing.eur, currency)}
                  </strong>{' '}
                  (Cardmarket / TCGplayer)
                </>
              ) : (
                <span>Puoi salvare la foto subito e collegare il prezzo anche in seguito</span>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="soft-pill px-4 py-2.5 rounded-full text-xs font-semibold"
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={saving}
                className="soft-btn-primary px-6 py-2.5 rounded-full text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{saving ? 'Salvataggio...' : 'Salva nel Raccoglitore'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
