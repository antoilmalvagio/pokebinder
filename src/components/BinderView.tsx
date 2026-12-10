import { useMemo, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import type { Album, CardEntry, Currency } from '../types';
import { formatMoney, getCardUnitPrice, getPrimaryCardImage } from '../utils/format';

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
  const [preferOfficial, setPreferOfficial] = useState(false);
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

  // Fill remaining slots up to 9 pockets for the authentic 3x3 physical binder sheet
  const slots: Array<CardEntry | null> = [...pageCards];
  while (slots.length < CARDS_PER_PAGE) {
    slots.push(null);
  }

  const hasAnyRealPhotos = albumCards.some((c) => Boolean(c.photoUrl));

  const handleDemo = async () => {
    setSeeding(true);
    try {
      await onSeedDemo();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <section className="space-y-4 sm:space-y-5">
      {/* Calm Single-Row Binder Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <select
            aria-label="Seleziona raccoglitore"
            value={activeAlbum.id}
            onChange={(e) => {
              onChangeAlbum(e.target.value);
              setPage(0);
            }}
            className="soft-pill px-3.5 py-2 rounded-full text-sm font-display font-extrabold cursor-pointer focus:outline-none max-w-[240px] truncate"
            style={{ color: 'var(--text-main)' }}
          >
            {albums.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <span className="text-xs font-medium hidden sm:inline" style={{ color: 'var(--text-muted)' }}>
            {albumCards.length} {albumCards.length === 1 ? 'carta' : 'carte'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Quiet Search */}
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-subtle)' }}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Cerca carta o set..."
              className="soft-input pl-8 pr-3 py-1.5 rounded-full text-xs w-40 sm:w-48"
            />
          </div>

          {/* Sort Pill */}
          <select
            aria-label="Ordina carte"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'recent' | 'valueDesc' | 'nameAsc')}
            className="soft-pill px-3 py-1.5 rounded-full text-xs font-semibold cursor-pointer focus:outline-none"
            style={{ color: 'var(--text-muted)' }}
          >
            <option value="recent">Più recenti</option>
            <option value="valueDesc">Valore decrescente</option>
            <option value="nameAsc">Nome A–Z</option>
          </select>

          {/* Real Photo vs Official Scan Toggle */}
          {hasAnyRealPhotos && (
            <button
              type="button"
              onClick={() => setPreferOfficial((v) => !v)}
              className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
              style={{ color: 'var(--text-main)' }}
              title="Alterna tra le tue foto caricate e le scansioni ufficiali TCGdex"
            >
              {preferOfficial ? (
                <>
                  <ImageIcon className="w-3.5 h-3.5 text-blue-500" />
                  <span>Scansioni HD</span>
                </>
              ) : (
                <>
                  <Camera className="w-3.5 h-3.5 text-rose-500" />
                  <span>Le Tue Foto</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Empty Album Welcome Experience */}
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
              Il raccoglitore &ldquo;{activeAlbum.name}&rdquo; è pronto
            </h2>
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              Carica o scatta la foto di una tua carta Pokémon: riconosceremo nome, edizione e
              valore live da Cardmarket, mostrando la tua foto reale dentro la tasca.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onOpenScanner}
              className="soft-btn-crimson px-6 py-3 rounded-full text-sm font-bold inline-flex items-center gap-2"
            >
              <Camera className="w-4 h-4" />
              <span>Carica la Prima Foto</span>
            </button>

            <button
              type="button"
              onClick={handleDemo}
              disabled={seeding}
              className="soft-pill soft-pill-interactive px-5 py-3 rounded-full text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-60"
            >
              <Sparkles className="w-4 h-4 text-amber-500" />
              <span>{seeding ? 'Caricamento prezzi live...' : 'Prova con 4 carte d’esempio'}</span>
            </button>
          </div>
        </div>
      ) : (
        /* Physical 9-Pocket (3×3) Binder Sheet */
        <div className="binder-sheet rounded-3xl p-3 sm:p-5 space-y-4">
          {/* Subtle Sheet Page Header */}
          <div
            className="flex items-center justify-between px-1 pb-2.5 border-b text-xs"
            style={{ borderColor: 'var(--divider)', color: 'var(--text-muted)' }}
          >
            <span className="font-semibold">
              Foglio {safePage + 1} di {totalPages}
            </span>
            <span>Tocca una carta per ispezionarla in 3D e confrontare i prezzi</span>
          </div>

          {/* 3x3 Recessed Pocket Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-5">
            {slots.map((card, idx) => {
              if (!card) {
                return (
                  <button
                    key={`empty-${idx}`}
                    type="button"
                    onClick={onOpenScanner}
                    className="group text-left focus:outline-none"
                  >
                    <div className="pocket-recess rounded-2xl p-2 sm:p-2.5 transition-all">
                      <div
                        className="aspect-[5/7] rounded-xl border border-dashed flex flex-col items-center justify-center gap-2 transition-colors group-hover:border-blue-400"
                        style={{
                          borderColor: 'var(--divider)',
                          color: 'var(--text-subtle)',
                        }}
                      >
                        <div className="soft-pill w-10 h-10 rounded-full flex items-center justify-center group-hover:scale-105 transition-transform">
                          <Plus className="w-4 h-4" />
                        </div>
                        <span className="text-[11px] font-semibold">Carica foto</span>
                      </div>
                    </div>
                    <div
                      className="mt-1.5 px-1 text-[11px] text-center"
                      style={{ color: 'var(--text-subtle)' }}
                    >
                      Tasca libera
                    </div>
                  </button>
                );
              }

              const imgSrc = getPrimaryCardImage(card, preferOfficial);
              const unitPrice = getCardUnitPrice(card, currency);
              const showingUserPhoto = Boolean(card.photoUrl) && (!preferOfficial || !card.officialImage);

              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => onInspectCard(card)}
                  className="group text-left focus:outline-none w-full"
                >
                  {/* Recessed Plastic Pocket */}
                  <div className="pocket-recess rounded-2xl p-2 sm:p-2.5">
                    <div className="card-sleeve aspect-[5/7] w-full bg-slate-900/10 dark:bg-black/30 relative">
                      {imgSrc ? (
                        <img
                          src={imgSrc}
                          alt={`${card.name} — ${card.setName}`}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center bg-gradient-to-br from-slate-200 to-slate-300 dark:from-slate-800 dark:to-slate-900">
                          <span className="font-display font-bold text-sm">{card.name}</span>
                          <span className="text-[11px] opacity-70 mt-1">{card.setName}</span>
                        </div>
                      )}

                      {/* Quiet Real-Photo Indicator Dot */}
                      {showingUserPhoto && (
                        <span
                          title="La tua foto reale"
                          className="absolute top-2 left-2 z-10 px-2 py-0.5 rounded-full text-[10px] font-bold bg-black/55 text-white backdrop-blur-sm inline-flex items-center gap-1"
                        >
                          <Camera className="w-2.5 h-2.5" />
                          Foto
                        </span>
                      )}

                      {/* Quantity pill when > 1 */}
                      {card.quantity > 1 && (
                        <span className="absolute top-2 right-2 z-10 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-black/65 text-white backdrop-blur-sm">
                          ×{card.quantity}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Calm Caption Beneath the Pocket (never covers artwork) */}
                  <div className="mt-2 px-1 flex items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-bold truncate">{card.name}</div>
                      <div
                        className="text-[11px] truncate"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {card.setName}
                        {card.localId ? ` · #${card.localId}` : ''}
                      </div>
                    </div>
                    <span
                      className="text-xs sm:text-sm font-extrabold tabular-nums shrink-0"
                      style={{ color: 'var(--accent-blue-from)' }}
                    >
                      {formatMoney(unitPrice, currency)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Page Navigation Controls */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="soft-pill soft-pill-interactive w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-40"
                aria-label="Pagina precedente"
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
                aria-label="Pagina successiva"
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
