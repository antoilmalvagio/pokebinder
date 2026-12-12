import { useMemo, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Grid3X3,
  Image as ImageIcon,
  List,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import type { Album, CardEntry, Currency } from '../types';
import {
  formatMoney,
  getCardUnitPrice,
  isExStampedEraSet,
  LANGUAGE_LABELS,
} from '../utils/format';

interface BinderViewProps {
  albums: Album[];
  activeAlbum: Album;
  cards: CardEntry[];
  currency: Currency;
  onChangeAlbum: (albumId: string) => void;
  onInspectCard: (card: CardEntry) => void;
  onOpenScanner: () => void;
  onOpenManualAdd: () => void;
  onSeedDemo: () => Promise<void>;
}

const CARDS_PER_PAGE = 9;

export function BinderView({
  albums,
  activeAlbum,
  cards,
  currency,
  onChangeAlbum,
  onInspectCard,
  onOpenScanner,
  onOpenManualAdd,
  onSeedDemo,
}: BinderViewProps) {
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'valueDesc' | 'nameAsc'>('recent');
  // Digitalized Collection List (like PullVue Screenshot 2) vs Physical 3x3 Binder!
  const [viewLayout, setViewLayout] = useState<'list' | 'binder'>('list');
  // Default to crisp official digitalized card preview (with 1-tap toggle to real captured photos!)
  const [preferRealPhoto, setPreferRealPhoto] = useState(false);
  const [page, setPage] = useState(0);
  const [seeding, setSeeding] = useState(false);

  const albumCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = cards.filter((c) => {
      if (c.albumId !== activeAlbum.id) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.setName.toLowerCase().includes(q) ||
        c.localId.toLowerCase().includes(q)
      );
    });

    return filtered
      .map((card) => ({ card, unitPrice: getCardUnitPrice(card, currency) }))
      .sort((a, b) => {
        if (sortBy === 'valueDesc') {
          return (b.unitPrice || 0) - (a.unitPrice || 0);
        }
        if (sortBy === 'nameAsc') {
          return a.card.name.localeCompare(b.card.name, 'it');
        }
        return new Date(b.card.createdAt).getTime() - new Date(a.card.createdAt).getTime();
      });
  }, [cards, activeAlbum.id, search, sortBy, currency]);

  const totalPages = Math.max(1, Math.ceil(albumCards.length / CARDS_PER_PAGE));
  const safePage = Math.min(page, totalPages - 1);
  const pageCards = albumCards.slice(safePage * CARDS_PER_PAGE, (safePage + 1) * CARDS_PER_PAGE);

  const slots: Array<{ card: CardEntry; unitPrice: number | null } | null> = [...pageCards];
  while (slots.length < CARDS_PER_PAGE) {
    slots.push(null);
  }

  const getPreviewSrc = (card: CardEntry) => {
    if (preferRealPhoto) {
      return card.photoUrl || card.officialImage || '';
    }
    return card.officialImage || card.photoUrl || '';
  };

  const handleDemo = async () => {
    setSeeding(true);
    try {
      await onSeedDemo();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <section className="space-y-3 sm:space-y-4">
      {/* Compact Single-Line Mobile Toolbar */}
      <div className="flex items-center justify-between gap-2">
        <select
          aria-label="Seleziona raccoglitore"
          value={activeAlbum.id}
          onChange={(e) => {
            onChangeAlbum(e.target.value);
            setPage(0);
          }}
          className="soft-pill px-3 py-2 rounded-full text-xs sm:text-sm font-display font-extrabold cursor-pointer focus:outline-none min-w-0 flex-1 max-w-[180px] sm:max-w-[240px] truncate"
          style={{ color: 'var(--text-main)' }}
        >
          {albums.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Lista vs Album 3x3 */}
          <div className="soft-pill p-0.5 rounded-full inline-flex items-center">
            <button
              type="button"
              onClick={() => setViewLayout('list')}
              aria-label="Vista Lista"
              className={`px-2.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1 ${
                viewLayout === 'list' ? 'soft-btn-primary' : ''
              }`}
              style={viewLayout === 'list' ? undefined : { color: 'var(--text-muted)' }}
            >
              <List className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">Lista</span>
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('binder')}
              aria-label="Vista Album 3x3"
              className={`px-2.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1 ${
                viewLayout === 'binder' ? 'soft-btn-primary' : ''
              }`}
              style={viewLayout === 'binder' ? undefined : { color: 'var(--text-muted)' }}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">3×3</span>
            </button>
          </div>

          <select
            aria-label="Ordina carte"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'recent' | 'valueDesc' | 'nameAsc')}
            className="soft-pill px-2.5 py-1.5 rounded-full text-xs font-semibold cursor-pointer focus:outline-none"
            style={{ color: 'var(--text-muted)' }}
          >
            <option value="recent">Recenti</option>
            <option value="valueDesc">€ ↓</option>
            <option value="nameAsc">A–Z</option>
          </select>

          {albumCards.some(({ card }) => Boolean(card.photoUrl)) && (
            <button
              type="button"
              onClick={() => setPreferRealPhoto((v) => !v)}
              aria-label="Alterna tra carte HD e foto scattate"
              className="soft-pill soft-pill-interactive w-8 h-8 sm:w-auto sm:px-3 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              title="Alterna tra carte digitalizzate HD e foto scattate"
            >
              {preferRealPhoto ? (
                <>
                  <Camera className="w-3.5 h-3.5 text-rose-500" />
                  <span className="hidden sm:inline">Foto Reali</span>
                </>
              ) : (
                <>
                  <ImageIcon className="w-3.5 h-3.5 text-blue-500" />
                  <span className="hidden sm:inline">Carte HD</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Rounded Search Pill + Direct Manual Add Button (no camera needed!) */}
      {(albumCards.length > 0 || search) && (
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-subtle)' }}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Cerca tra le tue carte"
              className="soft-input w-full pl-10 pr-4 py-2.5 rounded-full text-base sm:text-sm"
            />
          </div>
          <button
            type="button"
            onClick={onOpenManualAdd}
            className="soft-btn-primary px-3.5 py-2.5 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0"
            title="Cerca e aggiungi una carta senza usare la fotocamera"
          >
            <Plus className="w-4 h-4" />
            <span>Aggiungi</span>
          </button>
        </div>
      )}

      {/* Empty State */}
      {albumCards.length === 0 && !search ? (
        <div className="binder-sheet rounded-3xl p-8 sm:p-12 text-center space-y-5">
          <div className="w-20 h-20 mx-auto rounded-3xl overflow-hidden soft-pill p-1">
            <img
              src="/pokebinder-icon.jpg"
              alt="PokéBinder"
              className="w-full h-full object-cover rounded-[19px]"
            />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h2 className="font-display text-xl font-extrabold">
              Aggiungi le tue carte Pokémon
            </h2>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              Cerca manualmente tra oltre 22.000 carte oppure punta la fotocamera per il
              riconoscimento automatico con quotazioni Cardmarket.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onOpenManualAdd}
              className="soft-btn-primary px-6 py-3 rounded-full text-sm font-bold inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Cerca e aggiungi</span>
            </button>

            <button
              type="button"
              onClick={onOpenScanner}
              className="soft-btn-crimson px-6 py-3 rounded-full text-sm font-bold inline-flex items-center gap-2"
            >
              <Camera className="w-4 h-4" />
              <span>Avvia Auto-Scanner</span>
            </button>

            <button
              type="button"
              onClick={handleDemo}
              disabled={seeding}
              className="soft-pill soft-pill-interactive px-5 py-3 rounded-full text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
            >
              <Sparkles className="w-4 h-4 text-amber-500" />
              <span>{seeding ? 'Caricamento...' : 'Prova con 4 carte d’esempio'}</span>
            </button>
          </div>
        </div>
      ) : viewLayout === 'list' ? (
        /* ==================== DIGITALIZED COLLECTION LIST ==================== */
        <div className="binder-sheet rounded-2xl sm:rounded-3xl divide-y overflow-hidden" style={{ borderColor: 'var(--divider)' }}>
          {albumCards.map(({ card, unitPrice }) => {
            const imgSrc = getPreviewSrc(card);
            const variantShort =
              card.variant === 'holo'
                ? 'Holo'
                : card.variant === 'reverse'
                  ? isExStampedEraSet(card.setId, card.tcgdexId)
                    ? 'Reverse (Timbro)'
                    : 'Reverse'
                  : card.variant === 'firstEdition'
                    ? '1ª Ed.'
                    : 'Normale';
            const langLabel = LANGUAGE_LABELS[card.language] || card.language;

            return (
              <button
                key={card.id}
                type="button"
                onClick={() => onInspectCard(card)}
                className="card-row-opt w-full px-3.5 sm:px-5 py-3 flex items-center gap-3 text-left active:bg-black/[0.04] dark:active:bg-white/[0.05]"
                style={{ borderColor: 'var(--divider)' }}
              >
                {/* Crisp Miniature Card Preview */}
                <div className="w-11 h-[62px] sm:w-12 sm:h-[68px] rounded-lg overflow-hidden shrink-0 shadow-sm bg-black/10 relative">
                  {imgSrc ? (
                    <img
                      src={imgSrc}
                      alt={card.name}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : null}
                  {card.quantity > 1 && (
                    <span className="absolute bottom-0.5 right-0.5 px-1.5 rounded-full text-[9px] font-mono font-bold bg-black/75 text-white">
                      ×{card.quantity}
                    </span>
                  )}
                </div>

                {/* 3-Line Clean Metadata Hierarchy */}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-display text-sm sm:text-base font-extrabold truncate">{card.name}</div>
                  <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                    {card.setName}
                    {card.localId
                      ? ` · ${card.localId}${card.setTotal ? `/${card.setTotal}` : ''}`
                      : ''}
                  </div>
                  <div className="text-[11px] truncate" style={{ color: 'var(--text-subtle)' }}>
                    {variantShort} · {langLabel} · {card.grade || card.condition}
                  </div>
                </div>

                {/* Unlocked Right-Aligned Market Price */}
                <div className="text-right shrink-0 pl-1.5">
                  <div className="font-display text-sm sm:text-base font-extrabold tabular-nums">
                    {formatMoney(unitPrice, currency)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        /* ==================== PHYSICAL 9-POCKET (3×3) BINDER VIEW ==================== */
        <div className="binder-sheet rounded-2xl sm:rounded-3xl p-2.5 sm:p-5 space-y-3">
          <div
            className="flex items-center justify-between px-1 pb-2 border-b text-xs"
            style={{ borderColor: 'var(--divider)', color: 'var(--text-muted)' }}
          >
            <span className="font-semibold">
              Foglio {safePage + 1} di {totalPages}
            </span>
            <span>Tocca per 3D</span>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:gap-5">
            {slots.map((slot, idx) => {
              if (!slot) {
                return (
                  <button
                    key={`empty-${idx}`}
                    type="button"
                    onClick={onOpenManualAdd}
                    className="group text-left focus:outline-none"
                  >
                    <div className="pocket-recess rounded-xl sm:rounded-2xl p-1 sm:p-2.5">
                      <div
                        className="aspect-[5/7] rounded-lg sm:rounded-xl border border-dashed flex flex-col items-center justify-center gap-1"
                        style={{ borderColor: 'var(--divider)', color: 'var(--text-subtle)' }}
                      >
                        <Plus className="w-4 h-4" />
                        <span className="text-[10px] font-semibold">Aggiungi</span>
                      </div>
                    </div>
                  </button>
                );
              }

              const { card, unitPrice } = slot;
              const imgSrc = getPreviewSrc(card);

              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => onInspectCard(card)}
                  className="group text-left focus:outline-none w-full"
                >
                  <div className="pocket-recess rounded-xl sm:rounded-2xl p-1 sm:p-2.5">
                    <div className="card-sleeve aspect-[5/7] w-full bg-slate-900/10 dark:bg-black/30 relative">
                      {imgSrc && (
                        <img
                          src={imgSrc}
                          alt={card.name}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                      )}
                      {card.grade && (
                        <span className="absolute top-1 left-1 z-10 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-amber-400 text-slate-950">
                          {card.grade}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-1 px-0.5 flex items-baseline justify-between gap-1">
                    <span className="text-[10px] sm:text-xs font-bold truncate">{card.name}</span>
                    <span
                      className="text-[10px] sm:text-xs font-extrabold tabular-nums shrink-0"
                      style={{ color: 'var(--accent-blue-from)' }}
                    >
                      {formatMoney(unitPrice, currency)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="soft-pill soft-pill-interactive w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                {safePage + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="soft-pill soft-pill-interactive w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
