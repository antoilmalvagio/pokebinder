import { useMemo, useState } from 'react';
import { Camera, RefreshCw } from 'lucide-react';
import type { Album, CardEntry, Currency } from '../types';
import {
  formatMoney,
  formatRelativeDate,
  getCardTotalValue,
  getCardUnitPrice,
  getPrimaryCardImage,
} from '../utils/format';

interface MarketViewProps {
  albums: Album[];
  cards: CardEntry[];
  currency: Currency;
  autoRefreshingPrices?: boolean;
  lastPriceRefreshAt?: string;
  onInspectCard: (card: CardEntry) => void;
  onRefreshAll: () => Promise<number>;
}

export function MarketView({
  albums,
  cards,
  currency,
  autoRefreshingPrices = false,
  lastPriceRefreshAt = '',
  onInspectCard,
  onRefreshAll,
}: MarketViewProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const stats = useMemo(() => {
    let totalValue = 0;
    let totalCopies = 0;
    let totalCost = 0;
    let costTrackedCount = 0;

    for (const c of cards) {
      totalCopies += c.quantity || 1;
      totalValue += getCardTotalValue(c, currency);
      if (c.purchasePrice !== null && c.purchasePrice !== undefined) {
        totalCost += c.purchasePrice * (c.quantity || 1);
        costTrackedCount += 1;
      }
    }

    const topCards = [...cards]
      .sort((a, b) => getCardTotalValue(b, currency) - getCardTotalValue(a, currency))
      .slice(0, 8);

    const bySetMap = new Map<string, { setName: string; count: number; value: number }>();
    for (const c of cards) {
      const key = c.setName || 'Altro';
      const entry = bySetMap.get(key) || { setName: key, count: 0, value: 0 };
      entry.count += c.quantity || 1;
      entry.value += getCardTotalValue(c, currency);
      bySetMap.set(key, entry);
    }
    const bySet = [...bySetMap.values()].sort((a, b) => b.value - a.value).slice(0, 6);

    const byAlbum = albums.map((a) => {
      const list = cards.filter((c) => c.albumId === a.id);
      const value = list.reduce((sum, c) => sum + getCardTotalValue(c, currency), 0);
      return { album: a, count: list.length, value };
    });

    return {
      totalValue,
      totalCopies,
      totalCost,
      costTrackedCount,
      profit: costTrackedCount > 0 ? totalValue - totalCost : null,
      topCards,
      bySet,
      byAlbum,
    };
  }, [albums, cards, currency]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    setStatusMsg('');
    try {
      const updated = await onRefreshAll();
      setStatusMsg(`Aggiornati i prezzi live di ${updated} carte da TCGdex.`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Errore durante l’aggiornamento.');
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <section className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight">
            Valutazione &amp; Mercato
          </h2>
          <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Quotazioni live Cardmarket (EUR) e TCGplayer (USD) della tua collezione
          </p>
          <p className="text-[11px] mt-1 font-medium" style={{ color: 'var(--text-subtle)' }}>
            {autoRefreshingPrices
              ? 'Aggiornamento automatico 24h in corso...'
              : lastPriceRefreshAt
                ? `Aggiornamento automatico attivo (ogni 24h) · Ultimo controllo: ${formatRelativeDate(lastPriceRefreshAt)}`
                : 'Aggiornamento automatico attivo all’apertura (ogni 24h)'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefreshAll}
          disabled={refreshing || autoRefreshingPrices || cards.length === 0}
          className="soft-btn-primary px-4 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing || autoRefreshingPrices ? 'animate-spin' : ''}`} />
          <span>{refreshing || autoRefreshingPrices ? 'Aggiornamento...' : 'Aggiorna Tutti i Prezzi'}</span>
        </button>
      </div>

      {statusMsg && (
        <div className="soft-pill rounded-2xl px-4 py-2.5 text-xs font-semibold" style={{ color: 'var(--accent-blue-from)' }}>
          {statusMsg}
        </div>
      )}

      {/* Calm Primary Valuation Banner */}
      <div className="binder-sheet rounded-3xl p-6 sm:p-7 flex flex-wrap items-center justify-between gap-6">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
            Valore Complessivo Stimato
          </div>
          <div
            className="font-display text-3xl sm:text-4xl font-extrabold tabular-nums mt-1"
            style={{ color: 'var(--accent-blue-from)' }}
          >
            {formatMoney(stats.totalValue, currency)}
          </div>
          <div className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
            {stats.totalCopies} {stats.totalCopies === 1 ? 'copia totale' : 'copie totali'} in {albums.length}{' '}
            {albums.length === 1 ? 'raccoglitore' : 'raccoglitori'}
          </div>
        </div>

        {stats.profit !== null && (
          <div className="pocket-recess rounded-2xl px-4 py-3 text-right">
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Differenza su costo d’acquisto ({formatMoney(stats.totalCost, currency)})
            </div>
            <div
              className={`font-display text-xl font-extrabold tabular-nums ${
                stats.profit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'
              }`}
            >
              {stats.profit >= 0 ? '+' : ''}
              {formatMoney(stats.profit, currency)}
            </div>
          </div>
        )}
      </div>

      {cards.length === 0 ? (
        <div className="binder-sheet rounded-3xl p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
          Aggiungi le tue prime carte per vedere la classifica di valore e la ripartizione per edizione.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Top Cards by Value with Real Photo Previews */}
          <div className="lg:col-span-7 binder-sheet rounded-3xl p-5 space-y-3">
            <h3 className="font-display text-base font-extrabold">Carte di Maggior Valore</h3>
            <div className="space-y-2">
              {stats.topCards.map((card, idx) => {
                const imgSrc = getPrimaryCardImage(card);
                const val = getCardTotalValue(card, currency);
                const unit = getCardUnitPrice(card, currency);
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => onInspectCard(card)}
                    className="soft-pill soft-pill-interactive w-full p-2.5 rounded-2xl flex items-center gap-3 text-left"
                  >
                    <span
                      className="font-mono text-xs font-bold w-5 text-center shrink-0"
                      style={{ color: 'var(--text-subtle)' }}
                    >
                      {idx + 1}
                    </span>

                    <div className="w-10 h-14 rounded-lg overflow-hidden shrink-0 bg-black/10 relative">
                      {imgSrc && <img src={imgSrc} alt={card.name} className="w-full h-full object-cover" />}
                      {card.photoUrl && (
                        <span
                          title="Foto reale"
                          className="absolute bottom-0.5 right-0.5 w-4 h-4 rounded-full bg-black/65 text-white flex items-center justify-center"
                        >
                          <Camera className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold truncate">{card.name}</div>
                      <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                        {card.setName}
                        {card.localId ? ` · #${card.localId}` : ''} · {card.condition}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-sm font-extrabold tabular-nums" style={{ color: 'var(--accent-blue-from)' }}>
                        {formatMoney(val, currency)}
                      </div>
                      {card.quantity > 1 && (
                        <div className="text-[10px] tabular-nums" style={{ color: 'var(--text-subtle)' }}>
                          {card.quantity} × {formatMoney(unit, currency)}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Breakdown by Set & Album */}
          <div className="lg:col-span-5 space-y-5">
            <div className="binder-sheet rounded-3xl p-5 space-y-3">
              <h3 className="font-display text-base font-extrabold">Valore per Edizione</h3>
              <div className="space-y-3">
                {stats.bySet.map((s) => {
                  const pct = stats.totalValue > 0 ? Math.max(4, Math.round((s.value / stats.totalValue) * 100)) : 0;
                  return (
                    <div key={s.setName} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold truncate pr-2">
                          {s.setName}{' '}
                          <span style={{ color: 'var(--text-subtle)' }}>({s.count})</span>
                        </span>
                        <span className="font-bold tabular-nums shrink-0">{formatMoney(s.value, currency)}</span>
                      </div>
                      <div className="pocket-recess h-2 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${pct}%`,
                            background: 'linear-gradient(90deg, var(--accent-blue-from), var(--accent-blue-to))',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="binder-sheet rounded-3xl p-5 space-y-2.5">
              <h3 className="font-display text-base font-extrabold">Per Raccoglitore</h3>
              {stats.byAlbum.map(({ album, count, value }) => (
                <div
                  key={album.id}
                  className="flex items-center justify-between text-xs py-1.5 border-b last:border-b-0"
                  style={{ borderColor: 'var(--divider)' }}
                >
                  <div>
                    <div className="font-bold">{album.name}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-subtle)' }}>
                      {count} {count === 1 ? 'carta' : 'carte'}
                    </div>
                  </div>
                  <span className="font-extrabold tabular-nums">{formatMoney(value, currency)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
