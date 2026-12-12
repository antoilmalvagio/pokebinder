import { useRef, useState } from 'react';
import {
  Camera,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Trash2,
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
} from '../types';
import { getContextualVariantTip } from '../utils/variantDetector';
import { computeClientPrices } from '../utils/clientTcg';
import {
  buildCardmarketUrl,
  CONDITION_LABELS,
  formatMoney,
  formatRelativeDate,
  getCardBasePrice,
  getCardUnitPrice,
  getLanguageMultiplier,
  getPriceMultiplier,
  getVariantLabel,
  GRADE_MULTIPLIERS,
  LANGUAGE_LABELS,
  VARIANT_LABELS,
} from '../utils/format';

interface CardInspectModalProps {
  card: CardEntry;
  albums: Album[];
  currency: Currency;
  onClose: () => void;
  onUpdated: (card: CardEntry) => void;
  onDeleted: (cardId: string) => void;
}

export function CardInspectModal({
  card,
  albums,
  currency,
  onClose,
  onUpdated,
  onDeleted,
}: CardInspectModalProps) {
  const photoInputRef = useRef<HTMLInputElement>(null);

  const [showOfficial, setShowOfficial] = useState(!card.photoUrl);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, gx: 50, gy: 50, active: false });

  const [albumId, setAlbumId] = useState(card.albumId);
  const [language, setLanguage] = useState<CardLanguage>(card.language || 'it');
  const [variant, setVariant] = useState<CardVariant>(card.variant);
  const [condition, setCondition] = useState<CardCondition>(card.condition);
  const [grade, setGrade] = useState<string>(card.grade || '');
  const [quantity, setQuantity] = useState(card.quantity);
  const [purchasePrice, setPurchasePrice] = useState(
    card.purchasePrice !== null && card.purchasePrice !== undefined ? String(card.purchasePrice) : ''
  );
  const [customPrice, setCustomPrice] = useState(
    card.customPrice !== null && card.customPrice !== undefined ? String(card.customPrice) : ''
  );
  const [editingPrice, setEditingPrice] = useState(
    card.customPrice !== null && card.customPrice !== undefined
  );
  const [notes, setNotes] = useState(card.notes || '');

  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [feedback, setFeedback] = useState('');

  const activeImage = showOfficial
    ? card.officialImage || card.photoUrl
    : card.photoUrl || card.officialImage;

  // Live-adjusted valuation reacts immediately as user changes Variant, Language, Condition or Grade!
  const effectivePricing =
    card.pricing?.cardmarket || card.pricing?.tcgplayer
      ? computeClientPrices(card.pricing, variant)
      : card.pricing;
  const basePrice = getCardBasePrice({ pricing: effectivePricing }, currency);
  const priceAdj = getPriceMultiplier(condition, grade);
  const langAdj = getLanguageMultiplier(language);
  const cleanCustomStr = customPrice.trim().replace(',', '.');
  const parsedCustomPrice =
    cleanCustomStr !== '' && !Number.isNaN(Number(cleanCustomStr)) && Number(cleanCustomStr) >= 0
      ? Number(cleanCustomStr)
      : null;
  const unitPrice = getCardUnitPrice(
    { pricing: effectivePricing, variant, condition, grade, language, customPrice: parsedCustomPrice },
    currency
  );
  const totalValue = (unitPrice || 0) * quantity;
  const parsedPurchase = purchasePrice.trim() !== '' ? Number(purchasePrice) : null;
  const profit =
    parsedPurchase !== null && !Number.isNaN(parsedPurchase) && unitPrice !== null
      ? totalValue - parsedPurchase * quantity
      : null;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    setTilt({
      rx: (0.5 - y) * 20,
      ry: (x - 0.5) * 20,
      gx: x * 100,
      gy: y * 100,
      active: true,
    });
  };

  const handleResetTilt = () => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 50, active: false });
  };

  const handleRefreshPrice = async () => {
    if (!card.tcgdexId) return;
    setRefreshing(true);
    setFeedback('');
    try {
      const updated = await api.refreshCardPrice(card.id);
      onUpdated(updated);
      setFeedback('Prezzo aggiornato da TCGdex / Cardmarket');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Errore aggiornamento prezzo');
    } finally {
      setRefreshing(false);
    }
  };

  const handleReplacePhoto = async (file: File) => {
    setUploadingPhoto(true);
    setFeedback('');
    try {
      const fd = new FormData();
      fd.append('photo', file);
      const updated = await api.updateCard(card.id, fd);
      onUpdated(updated);
      setShowOfficial(false);
      setFeedback('Foto reale aggiornata nell’album!');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Errore caricamento foto');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSaveChanges = async () => {
    setSaving(true);
    setFeedback('');
    try {
      const updated = await api.updateCard(card.id, {
        albumId,
        language,
        variant,
        condition,
        grade: grade || '',
        quantity,
        purchasePrice: purchasePrice.trim() === '' ? null : Number(purchasePrice.trim().replace(',', '.')),
        customPrice: parsedCustomPrice,
        notes,
      });
      onUpdated(updated);
      setFeedback('Modifiche salvate');
      if (parsedCustomPrice === null) setEditingPrice(false);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Errore salvataggio');
    } finally {
      setSaving(false);
    }
  };

  const handleResetAutoPrice = async () => {
    setCustomPrice('');
    setEditingPrice(false);
    setSaving(true);
    setFeedback('');
    try {
      const updated = await api.updateCard(card.id, { customPrice: null });
      onUpdated(updated);
      setFeedback('Ripristinato prezzo automatico');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Errore ripristino');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Rimuovere "${card.name}" dal raccoglitore?`)) return;
    try {
      await api.deleteCard(card.id);
      onDeleted(card.id);
      onClose();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Errore durante l’eliminazione');
    }
  };

  const cm = card.pricing?.cardmarket;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-5"
      style={{ background: 'var(--modal-backdrop)' }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="binder-sheet w-full max-w-4xl rounded-t-3xl sm:rounded-3xl overflow-hidden max-h-[92dvh] flex flex-col"
      >
        {/* Top Quiet Header */}
        <div
          className="px-5 sm:px-6 py-4 flex items-center justify-between border-b shrink-0"
          style={{ borderColor: 'var(--divider)' }}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
              <span className="font-semibold">{card.setName}</span>
              {card.localId && (
                <span className="font-mono">
                  #{card.localId}
                  {card.setTotal ? `/${card.setTotal}` : ''}
                </span>
              )}
              <span>· {LANGUAGE_LABELS[card.language] || card.language.toUpperCase()}</span>
              {card.rarity && <span>· {card.rarity}</span>}
            </div>
            <h2 className="font-display text-xl font-extrabold truncate">{card.name}</h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi scheda"
            className="soft-pill soft-pill-interactive w-9 h-9 rounded-full flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Showroom Body */}
        <div
          className="overflow-y-auto overscroll-contain p-4 sm:p-6"
          style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-7 items-start">
            {/* LEFT: 3D Tactile Card Inspection */}
            <div className="md:col-span-5 flex flex-col items-center space-y-3">
              <div className="tilt-stage w-full max-w-[195px] sm:max-w-[260px]">
                <div
                  onMouseMove={handleMouseMove}
                  onMouseLeave={handleResetTilt}
                  className="tilt-card aspect-[5/7] w-full rounded-2xl overflow-hidden relative bg-slate-900/10 dark:bg-black/40 cursor-grab"
                  style={{
                    transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) scale(${tilt.active ? 1.03 : 1})`,
                  }}
                >
                  {activeImage ? (
                    <img
                      src={activeImage}
                      alt={card.name}
                      className="w-full h-full object-cover select-none pointer-events-none"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center p-6 text-center font-display font-bold">
                      {card.name}
                    </div>
                  )}

                  {/* Dynamic Foil Light Glare */}
                  <div
                    className="tilt-glare"
                    style={{
                      opacity: tilt.active ? 0.85 : 0,
                      background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.85) 0%, rgba(195,228,255,0.32) 32%, transparent 68%)`,
                    }}
                  />

                  {uploadingPhoto && (
                    <div className="absolute inset-0 bg-black/50 flex items-center justify-center text-white">
                      <Loader2 className="w-7 h-7 animate-spin" />
                    </div>
                  )}
                </div>
              </div>

              <p className="text-[11px]" style={{ color: 'var(--text-subtle)' }}>
                Muovi il cursore sulla carta per inclinarla in 3D
              </p>

              {/* Toggle Your Real Photo vs Official Scan + Upload/Replace Photo */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                {card.photoUrl && card.officialImage && (
                  <div className="soft-pill p-1 rounded-full inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setShowOfficial(false)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1 ${
                        !showOfficial ? 'soft-btn-primary' : ''
                      }`}
                      style={showOfficial ? { color: 'var(--text-muted)' } : undefined}
                    >
                      <Camera className="w-3 h-3" />
                      <span>La Tua Foto</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowOfficial(true)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1 ${
                        showOfficial ? 'soft-btn-primary' : ''
                      }`}
                      style={!showOfficial ? { color: 'var(--text-muted)' } : undefined}
                    >
                      <ImageIcon className="w-3 h-3" />
                      <span>Scansione</span>
                    </button>
                  </div>
                )}

                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleReplacePhoto(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="soft-pill soft-pill-interactive px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Camera className="w-3.5 h-3.5 text-rose-500" />
                  <span>{card.photoUrl ? 'Sostituisci Foto' : 'Carica la Tua Foto'}</span>
                </button>
              </div>
            </div>

            {/* RIGHT: Market Pricing & Editable Collection Metadata */}
            <div className="md:col-span-7 space-y-4">
              {/* Calm Valuation Card */}
              <div className="pocket-recess rounded-2xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                      {getVariantLabel(variant, card.setId, card.tcgdexId)} · {langAdj.label} · {priceAdj.label}
                    </div>
                    <div
                      className="font-display text-3xl font-extrabold tabular-nums mt-0.5"
                      style={{ color: 'var(--accent-blue-from)' }}
                    >
                      {unitPrice !== null ? formatMoney(unitPrice, currency) : 'Non disp.'}
                    </div>
                    <div className="text-[11px] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5" style={{ color: 'var(--text-subtle)' }}>
                      <span>
                        {parsedCustomPrice !== null
                          ? 'Valore manuale personalizzato'
                          : unitPrice === null
                            ? 'Quotazione automatica non disponibile su TCGdex'
                            : cm
                              ? 'Fonte: Cardmarket EU (via TCGdex)'
                              : 'Stima da TCGplayer US (Cardmarket EU non disp.)'}
                        {parsedCustomPrice === null && basePrice !== null && (priceAdj.factor !== 1 || langAdj.factor !== 1)
                          ? ` · Base NM: ${formatMoney(basePrice, currency)}`
                          : ''}
                      </span>
                      <span>· Aggiornato: {formatRelativeDate(card.priceUpdatedAt)}</span>
                      <a
                        href={buildCardmarketUrl(card.name, card.localId, language)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-bold underline"
                        style={{ color: 'var(--accent-blue-from)' }}
                      >
                        <span>Apri su Cardmarket</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEditingPrice((v) => !v)}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 ${
                        editingPrice ? 'soft-btn-primary' : 'soft-pill soft-pill-interactive'
                      }`}
                      style={editingPrice ? undefined : { color: 'var(--accent-blue-from)' }}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>{parsedCustomPrice !== null ? 'Modifica' : 'Cambia prezzo'}</span>
                    </button>
                    {card.tcgdexId && (
                      <button
                        type="button"
                        onClick={handleRefreshPrice}
                        disabled={refreshing}
                        className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                        <span>Aggiorna</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Inline Manual Price Override (available on ANY card via "Cambia prezzo", or auto-shown when missing!) */}
                {(editingPrice || !cm || unitPrice === null || parsedCustomPrice !== null) && (
                  <div className="rounded-xl px-3 py-2.5 text-[11px] leading-snug bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 space-y-2">
                    {parsedCustomPrice !== null ? (
                      <div>
                        <strong>Valore manuale attivo</strong> ({formatMoney(parsedCustomPrice, currency)}): usato nel totale della collezione al posto della stima automatica.
                      </div>
                    ) : unitPrice === null ? (
                      <div>
                        ⚠️ <strong>Prezzo automatico non disponibile</strong>. Inserisci il tuo valore e tocca <strong>Salva</strong>:
                      </div>
                    ) : !cm ? (
                      <div>
                        ⚠️ <strong>Cardmarket EU assente</strong> (stima da TCGplayer US). Puoi impostare il valore europeo reale qui sotto:
                      </div>
                    ) : (
                      <div>
                        Inserisci il prezzo personalizzato per questa carta (sostituisce la stima di {formatMoney(unitPrice, currency)}):
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={customPrice}
                        onChange={(e) => setCustomPrice(e.target.value)}
                        placeholder={`Nuovo valore (${currency}), es. 25,00`}
                        className="soft-input flex-1 min-w-0 px-3 py-1.5 rounded-xl text-xs sm:text-sm font-mono font-bold"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleSaveChanges}
                        className="soft-btn-primary px-3 py-1.5 rounded-xl text-xs font-bold shrink-0 disabled:opacity-50"
                      >
                        Salva
                      </button>
                      {(parsedCustomPrice !== null || card.customPrice !== null) && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={handleResetAutoPrice}
                          className="soft-pill px-2.5 py-1.5 rounded-xl text-[11px] font-bold shrink-0 disabled:opacity-50"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          Auto
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Cardmarket Granular Breakdown */}
                {cm && (
                  <div
                    className="grid grid-cols-4 gap-2 pt-3 border-t text-center"
                    style={{ borderColor: 'var(--divider)' }}
                  >
                    <div>
                      <div className="text-[10px]" style={{ color: 'var(--text-subtle)' }}>
                        Trend CM
                      </div>
                      <div className="text-xs font-bold tabular-nums mt-0.5">
                        {formatMoney(cm.trend ?? cm.trendHolo, 'EUR')}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px]" style={{ color: 'var(--text-subtle)' }}>
                        Minimo
                      </div>
                      <div className="text-xs font-bold tabular-nums mt-0.5">
                        {formatMoney(cm.low ?? cm.lowHolo, 'EUR')}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px]" style={{ color: 'var(--text-subtle)' }}>
                        Media 7g
                      </div>
                      <div className="text-xs font-bold tabular-nums mt-0.5">
                        {formatMoney(cm.avg7, 'EUR')}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px]" style={{ color: 'var(--text-subtle)' }}>
                        Media 30g
                      </div>
                      <div className="text-xs font-bold tabular-nums mt-0.5">
                        {formatMoney(cm.avg30, 'EUR')}
                      </div>
                    </div>
                  </div>
                )}

                {profit !== null && (
                  <div
                    className="pt-2.5 border-t flex items-center justify-between text-xs"
                    style={{ borderColor: 'var(--divider)' }}
                  >
                    <span style={{ color: 'var(--text-muted)' }}>Bilancio rispetto al prezzo d’acquisto</span>
                    <span
                      className={`font-bold tabular-nums ${
                        profit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
                      }`}
                    >
                      {profit >= 0 ? '+' : ''}
                      {formatMoney(profit, currency)}
                    </span>
                  </div>
                )}
              </div>

              {/* Editable Properties */}
              <div className="grid grid-cols-2 gap-3">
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
                        {getVariantLabel(v, card.setId, card.tcgdexId)}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] mt-1 leading-snug" style={{ color: 'var(--text-muted)' }}>
                    {getContextualVariantTip(card.setId, card.setName, card.tcgdexId, [
                      'normal',
                      'holo',
                      'reverse',
                    ])}
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                    Condizione (aggiorna valore)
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

                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                    Lingua (aggiorna valore)
                  </label>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as CardLanguage)}
                    className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm"
                  >
                    {(Object.keys(LANGUAGE_LABELS) as CardLanguage[]).map((l) => (
                      <option key={l} value={l}>
                        {LANGUAGE_LABELS[l]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                    Gradazione (opzionale)
                  </label>
                  <select
                    value={grade}
                    onChange={(e) => setGrade(e.target.value)}
                    className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm"
                  >
                    <option value="">Non gradata (usa condizione)</option>
                    {Object.keys(GRADE_MULTIPLIERS).map((g) => (
                      <option key={g} value={g}>
                        {g} (×{GRADE_MULTIPLIERS[g]})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                      Quantità
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={quantity}
                      onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                      className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                      Valore man. ({currency})
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      placeholder="Auto"
                      value={customPrice}
                      onChange={(e) => setCustomPrice(e.target.value)}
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
                  Note
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Aggiungi dettagli sulla carta..."
                  className="soft-input w-full px-3 py-2 rounded-xl text-xs sm:text-sm"
                />
              </div>

              {feedback && (
                <div className="text-xs font-semibold" style={{ color: 'var(--accent-blue-from)' }}>
                  {feedback}
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleDelete}
                  className="soft-pill soft-pill-interactive px-3.5 py-2 rounded-full text-xs font-semibold text-rose-500 inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Elimina</span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveChanges}
                  disabled={saving}
                  className="soft-btn-primary px-5 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Salva Modifiche</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
