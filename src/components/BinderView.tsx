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

    return filtered.sort((a, b) => {
      if (sortBy === 'valueDesc') {
        return (getCardUnitPrice(b, currency) || 0) - (getCardUnitPrice(a, currency) || 0);
      }
      if (sortBy === 'nameAsc') {
        return a.name.localeCompare(b.name, 'it');
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [cards, activeAlbum.id, search, sortBy, currency]);

  const totalPages = Math.max(1, Math.ceil(albumCards.length / CARDS_PER_PAGE));
  const safePage = Math.min(page, totalPages - 1);
  const pageCards = albumCards.slice(safePage * CARDS_PER_PAGE, (safePage + 1) * CARDS_PER_PAGE);

  const slots: Array<CardEntry | null> = [...pageCards];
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
    <section className="space-y-4">
      {/* Header Row: Collezione / Album Switcher + Layout Switcher (Lista vs Album 3x3) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <select
            aria-label="Seleziona raccoglitore"
            value={activeAlbum.id}
            onChange={(e) => {
              onChangeAlbum(e.target.value);
              setPage(0);
            }}
            className="soft-pill px-3.5 py-2 rounded-full text-sm font-display font-extrabold cursor-pointer focus:outline-none max-w-[230px] truncate"
            style={{ color: 'var(--text-main)' }}
          >
            {albums.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          {/* Lista Digitalizzata vs Raccoglitore 3x3 */}
          <div className="soft-pill p-1 rounded-full inline-flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setViewLayout('list')}
              title="Vista Collezione Digitalizzata"
              className={`px-2.5 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1 transition ${
                viewLayout === 'list' ? 'soft-btn-primary' : ''
              }`}
              style={viewLayout === 'list' ? undefined : { color: 'var(--text-muted)' }}
            >
              <List className="w-3.5 h-3.5" />
              <span>Lista</span>
            </button>
            <button
              type="button"
              onClick={() => setViewLayout('binder')}
              title="Vista Raccoglitore 3×3"
              className={`px-2.5 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1 transition ${
                viewLayout === 'binder' ? 'soft-btn-primary' : ''
              }`}
              style={viewLayout === 'binder' ? undefined : { color: 'var(--text-muted)' }}
            >
              <Grid3X3 className="w-3.5 h-3.5" />
              <span>Album 3×3</span>
            </button>
          </div>

          <select
            aria-label="Ordina carte"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'recent' | 'valueDesc' | 'nameAsc')}
            className="soft-pill px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer focus:outline-none"
            style={{ color: 'var(--text-muted)' }}
          >
            <option value="recent">Recenti</option>
            <option value="valueDesc">Prezzo ↓</option>
            <option value="nameAsc">Nome A–Z</option>
          </select>

          {albumCards.some((c) => Boolean(c.photoUrl)) && (
            <button
              type="button"
              onClick={() => setPreferRealPhoto((v) => !v)}
              className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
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

      {/* Rounded Search Pill ("Cerca tra le tue carte" — just like Screenshot 2) */}
      {(albumCards.length > 0 || search) && (
        <div className="relative">
          <Search
            className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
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
            className="soft-input w-full pl-11 pr-4 py-3 rounded-full text-sm"
          />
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
              Inquadra una carta per iniziare
            </h2>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              Non serve nemmeno scattare la foto: punta la fotocamera sulla carta, PokéBinder la
              riconosce da oltre 22.000 carte Pokémon e mostra subito valore e anteprima.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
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
        /* ==================== DIGITALIZED COLLECTION LIST (SCREENSHOT 2 STYLE!) ==================== */
        <div className="binder-sheet rounded-3xl divide-y overflow-hidden" style={{ borderColor: 'var(--divider)' }}>
          {albumCards.map((card) => {
            const imgSrc = getPreviewSrc(card);
            const unitPrice = getCardUnitPrice(card, currency);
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
                className="w-full px-4 sm:px-5 py-3.5 flex items-center gap-3.5 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.03] transition"
                style={{ borderColor: 'var(--divider)' }}
              >
                {/* Crisp Miniature Card Preview */}
                <div className="w-12 h-[68px] rounded-lg overflow-hidden shrink-0 shadow-md bg-black/10 relative">
                  {imgSrc ? (
                    <img
                      src={imgSrc}
                      alt={card.name}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  ) : null}
                  {card.quantity > 1 && (
                    <span className="absolute bottom-0.5 right-0.5 px-1.5 py-0.2 rounded-full text-[9px] font-mono font-bold bg-black/75 text-white">
                      ×{card.quantity}
                    </span>
                  )}
                </div>

                {/* 3-Line Clean Metadata Hierarchy */}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-display text-base font-extrabold truncate">{card.name}</div>
                  <div className="text-xs sm:text-sm truncate" style={{ color: 'var(--text-muted)' }}>
                    {card.setName}
                    {card.localId
                      ? ` · ${card.localId}${card.setTotal ? `/${card.setTotal}` : ''}`
                      : ''}
                  </div>
                  <div className="text-xs truncate" style={{ color: 'var(--text-subtle)' }}>
                    {variantShort} · {langLabel} · {card.grade || card.condition}
                  </div>
                </div>

                {/* Unlocked Right-Aligned Market Price */}
                <div className="text-right shrink-0 pl-2">
                  <div className="font-display text-base sm:text-lg font-extrabold tabular-nums">
                    {formatMoney(unitPrice, currency)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        /* ==================== PHYSICAL 9-POCKET (3×3) BINDER VIEW ==================== */
        <div className="binder-sheet rounded-3xl p-3 sm:p-5 space-y-4">
          <div
            className="flex items-center justify-between px-1 pb-2.5 border-b text-xs"
            style={{ borderColor: 'var(--divider)', color: 'var(--text-muted)' }}
          >
            <span className="font-semibold">
              Foglio {safePage + 1} di {totalPages}
            </span>
            <span>Tocca una carta per ispezionarla in 3D</span>
          </div>

          <div className="grid grid-cols-3 gap-2.5 sm:gap-5">
            {slots.map((card, idx) => {
              if (!card) {
                return (
                  <button
                    key={`empty-${idx}`}
                    type="button"
                    onClick={onOpenScanner}
                    className="group text-left focus:outline-none"
                  >
                    <div className="pocket-recess rounded-2xl p-1.5 sm:p-2.5">
                      <div
                        className="aspect-[5/7] rounded-xl border border-dashed flex flex-col items-center justify-center gap-1.5 transition-colors group-hover:border-blue-400"
                        style={{ borderColor: 'var(--divider)', color: 'var(--text-subtle)' }}
                      >
                        <div className="soft-pill w-9 h-9 rounded-full flex items-center justify-center">
                          <Plus className="w-4 h-4" />
                        </div>
                        <span className="text-[10px] sm:text-[11px] font-semibold">Scansiona</span>
                      </div>
                    </div>
                  </button>
                );
              }

              const imgSrc = getPreviewSrc(card);
              const unitPrice = getCardUnitPrice(card, currency);

              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => onInspectCard(card)}
                  className="group text-left focus:outline-none w-full"
                >
                  <div className="pocket-recess rounded-2xl p-1.5 sm:p-2.5">
                    <div className="card-sleeve aspect-[5/7] w-full bg-slate-900/10 dark:bg-black/30 relative">
                      {imgSrc && (
                        <img
                          src={imgSrc}
                          alt={card.name}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      )}
                      {card.grade && (
                        <span className="absolute top-1.5 left-1.5 z-10 px-1.5 py-0.5 rounded-md text-[9px] font-mono font-bold bg-amber-400 text-slate-950 shadow">
                          {card.grade}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-1.5 px-0.5 flex items-baseline justify-between gap-1">
                    <span className="text-[11px] sm:text-xs font-bold truncate">{card.name}</span>
                    <span
                      className="text-[11px] sm:text-xs font-extrabold tabular-nums shrink-0"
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
