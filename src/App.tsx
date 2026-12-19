import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Share, Smartphone, X } from 'lucide-react';
import { api } from './api';
import { applyAppUpdate, usePwaInstall } from './hooks/usePwaInstall';
import type { Album, AlbumTheme, AppSettings, CardEntry, Currency } from './types';
import {
  checkCloudAvailable,
  generateSyncCode,
  getLastSyncTime,
  getSavedSyncCode,
  mergeCollections,
  normalizeSyncCode,
  pullFromCloud,
  pushToCloud,
  saveSyncCode,
  setLastSyncTime,
} from './utils/cloudSync';
import { getCardTotalValue } from './utils/format';
import { TopBar } from './components/TopBar';
import { BottomNav, type MainTab } from './components/BottomNav';
import { BinderView } from './components/BinderView';
import { AlbumShelf } from './components/AlbumShelf';
import { MarketView } from './components/MarketView';
import { ScannerModal } from './components/ScannerModal';
import { CardInspectModal } from './components/CardInspectModal';
import { SettingsModal } from './components/SettingsModal';

const AUTO_PRICE_REFRESH_KEY = 'pokebinder-last-auto-price-refresh';
const AUTO_PRICE_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 ore

function getSavedPriceRefreshTime(): string {
  try {
    return localStorage.getItem(AUTO_PRICE_REFRESH_KEY) || '';
  } catch {
    return '';
  }
}

function savePriceRefreshTime(iso: string): void {
  try {
    localStorage.setItem(AUTO_PRICE_REFRESH_KEY, iso);
  } catch {
    // Ignore storage errors
  }
}

function getInitialDarkMode(): boolean {
  try {
    const saved = localStorage.getItem('pokebinder-theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  } catch {
    return false;
  }
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(getInitialDarkMode);
  const [activeTab, setActiveTab] = useState<MainTab>('binder');

  const [albums, setAlbums] = useState<Album[]>([]);
  const [cards, setCards] = useState<CardEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    currency: 'EUR',
    language: 'it',
    hasGeminiKey: false,
  });
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [activeAlbumId, setActiveAlbumId] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [scannerMode, setScannerMode] = useState<'camera' | 'gallery' | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [installGuideMode, setInstallGuideMode] = useState<'ios' | 'manual' | null>(null);
  const [inspectedCardId, setInspectedCardId] = useState<string | null>(null);

  // Cloudflare D1 Cloud Sync state
  const [cloudAvailable, setCloudAvailable] = useState(false);
  const [syncCode, setSyncCode] = useState<string>(getSavedSyncCode);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>(getLastSyncTime);
  const [cloudError, setCloudError] = useState('');
  const [autoRefreshingPrices, setAutoRefreshingPrices] = useState(false);
  const [lastPriceRefreshAt, setLastPriceRefreshAt] = useState<string>(getSavedPriceRefreshTime);
  const autoRefreshBusyRef = useRef(false);
  const syncTimerRef = useRef<number | null>(null);
  const stateRef = useRef({ albums, cards, settings });
  stateRef.current = { albums, cards, settings };

  const { isInstalled, hasUpdate, triggerInstall } = usePwaInstall();

  const handleInstallClick = async () => {
    const res = await triggerInstall();
    if (res === 'ios-guide') setInstallGuideMode('ios');
    else if (res === 'manual-guide') setInstallGuideMode('manual');
  };

  // Sync dark mode class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('pokebinder-theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  // Close open modals on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (inspectedCardId) setInspectedCardId(null);
        else if (scannerMode) setScannerMode(null);
        else if (settingsOpen) setSettingsOpen(false);
        else if (installGuideMode) setInstallGuideMode(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedCardId, scannerMode, settingsOpen, installGuideMode]);

  const scheduleCloudPush = useCallback(
    (
      override?: {
        albums?: Album[];
        cards?: CardEntry[];
        settings?: AppSettings;
      },
      codeOverride?: string
    ) => {
      const activeCode = codeOverride ?? syncCode;
      if (!activeCode || !cloudAvailable) return;
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);

      syncTimerRef.current = window.setTimeout(async () => {
        const snapshot = {
          albums: override?.albums ?? stateRef.current.albums,
          cards: override?.cards ?? stateRef.current.cards,
          settings: override?.settings ?? stateRef.current.settings,
        };
        setCloudSyncing(true);
        setCloudError('');
        try {
          const res = await pushToCloud(activeCode, {
            albums: snapshot.albums,
            cards: snapshot.cards,
            settings: snapshot.settings,
            mode: 'replace',
          });
          setLastSyncedAt(res.updatedAt);
        } catch (err) {
          setCloudError(err instanceof Error ? err.message : 'Errore sincronizzazione cloud');
        } finally {
          setCloudSyncing(false);
        }
      }, 650);
    },
    [syncCode, cloudAvailable]
  );

  const loadCollection = useCallback(async () => {
    setLoadError('');
    try {
      const [col, info, isCloudOk] = await Promise.all([
        api.getCollection(),
        api.getInfo(),
        checkCloudAvailable(),
      ]);
      setCloudAvailable(isCloudOk);

      let finalAlbums = col.albums;
      let finalCards = col.cards;
      let finalSettings = col.settings;

      // Auto-pull & merge from Cloudflare D1 if user has Cloud Sync enabled
      const savedCode = getSavedSyncCode();
      if (isCloudOk && savedCode) {
        setCloudSyncing(true);
        try {
          const remote = await pullFromCloud(savedCode);
          if (remote.exists) {
            const merged = mergeCollections(
              { albums: col.albums, cards: col.cards },
              { albums: remote.albums, cards: remote.cards }
            );
            const nextSettings: AppSettings = {
              ...col.settings,
              currency: remote.settings?.currency || col.settings.currency,
              language: remote.settings?.language || col.settings.language,
            };
            await api.importBackup({
              albums: merged.albums,
              cards: merged.cards,
              settings: nextSettings,
            });
            finalAlbums = merged.albums;
            finalCards = merged.cards;
            finalSettings = nextSettings;
            if (remote.updatedAt) {
              setLastSyncTime(remote.updatedAt);
              setLastSyncedAt(remote.updatedAt);
            }
            // If local device had extra offline cards not yet on cloud, push merged state back up
            if (merged.cards.length > remote.cards.length || merged.albums.length > remote.albums.length) {
              const pushed = await pushToCloud(savedCode, {
                albums: merged.albums,
                cards: merged.cards,
                settings: nextSettings,
                mode: 'upsert',
              });
              setLastSyncedAt(pushed.updatedAt);
            }
          } else if (col.cards.length > 0) {
            const pushed = await pushToCloud(savedCode, {
              albums: col.albums,
              cards: col.cards,
              settings: col.settings,
              mode: 'replace',
            });
            setLastSyncedAt(pushed.updatedAt);
          }
        } catch (err) {
          setCloudError(err instanceof Error ? err.message : 'Sync cloud temporaneamente non raggiungibile');
        } finally {
          setCloudSyncing(false);
        }
      }

      setAlbums(finalAlbums);
      setCards(finalCards);
      setSettings(finalSettings);
      setLanUrls(info.lanUrls || []);
      setActiveAlbumId((prev) =>
        prev && finalAlbums.some((a) => a.id === prev) ? prev : finalAlbums[0]?.id || ''
      );
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Impossibile connettersi al server PokéBinder.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCollection();
    return () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, [loadCollection]);

  // Silent automatic 24-hour background price refresh (on app open & when returning after 24h)
  const maybeRunAutoPriceRefresh = useCallback(async () => {
    if (autoRefreshBusyRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const currentCards = stateRef.current.cards;
    if (currentCards.length === 0) return;

    const lastIso = getSavedPriceRefreshTime();
    const lastMs = lastIso ? Date.parse(lastIso) : 0;
    const now = Date.now();
    if (Number.isFinite(lastMs) && lastMs > 0 && now - lastMs < AUTO_PRICE_REFRESH_INTERVAL_MS) {
      return;
    }

    const hasStaleCard = currentCards.some((c) => {
      if (!c.tcgdexId) return false;
      if (c.customPrice !== null && c.customPrice !== undefined) return false;
      const ts = c.priceUpdatedAt ? Date.parse(c.priceUpdatedAt) : 0;
      return !Number.isFinite(ts) || now - ts >= AUTO_PRICE_REFRESH_INTERVAL_MS;
    });

    const nowIso = new Date().toISOString();
    if (!hasStaleCard) {
      savePriceRefreshTime(nowIso);
      setLastPriceRefreshAt(nowIso);
      return;
    }

    autoRefreshBusyRef.current = true;
    setAutoRefreshingPrices(true);
    try {
      const res = await api.refreshStalePrices(AUTO_PRICE_REFRESH_INTERVAL_MS);
      const doneIso = new Date().toISOString();
      savePriceRefreshTime(doneIso);
      setLastPriceRefreshAt(doneIso);

      if (res.updated > 0) {
        let nextCardsSnapshot: CardEntry[] | null = null;
        setCards((prev) => {
          const next = prev.map((c) => {
            const upd = res.updates[c.id];
            if (!upd || (c.customPrice !== null && c.customPrice !== undefined)) return c;
            return {
              ...c,
              pricing: upd.pricing,
              priceUpdatedAt: upd.priceUpdatedAt,
              officialImage: c.officialImage || upd.officialImage || '',
            };
          });
          nextCardsSnapshot = next;
          return next;
        });
        if (nextCardsSnapshot) {
          scheduleCloudPush({ cards: nextCardsSnapshot });
        }
      }
    } catch {
      // Silent background refresh: never disturb the user on transient network failure
    } finally {
      autoRefreshBusyRef.current = false;
      setAutoRefreshingPrices(false);
    }
  }, [scheduleCloudPush]);

  useEffect(() => {
    if (loading || cards.length === 0) return;
    const timer = window.setTimeout(() => {
      void maybeRunAutoPriceRefresh();
    }, 1200);

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void maybeRunAutoPriceRefresh();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loading, cards.length, maybeRunAutoPriceRefresh]);

  const handleEnableNewCloudSync = async (): Promise<string> => {
    const code = generateSyncCode();
    setCloudSyncing(true);
    setCloudError('');
    try {
      const pushed = await pushToCloud(code, {
        albums: stateRef.current.albums,
        cards: stateRef.current.cards,
        settings: stateRef.current.settings,
        mode: 'replace',
      });
      saveSyncCode(code);
      setSyncCode(code);
      setLastSyncedAt(pushed.updatedAt);
      return code;
    } finally {
      setCloudSyncing(false);
    }
  };

  const handleConnectCloudCode = async (rawCode: string): Promise<void> => {
    const clean = normalizeSyncCode(rawCode);
    setCloudSyncing(true);
    setCloudError('');
    try {
      const remote = await pullFromCloud(clean);
      const localSnap = stateRef.current;

      if (remote.exists) {
        const merged = mergeCollections(
          { albums: localSnap.albums, cards: localSnap.cards },
          { albums: remote.albums, cards: remote.cards }
        );
        const nextSettings: AppSettings = {
          ...localSnap.settings,
          currency: remote.settings?.currency || localSnap.settings.currency,
          language: remote.settings?.language || localSnap.settings.language,
        };
        await api.importBackup({
          albums: merged.albums,
          cards: merged.cards,
          settings: nextSettings,
        });
        setAlbums(merged.albums);
        setCards(merged.cards);
        setSettings(nextSettings);
        setActiveAlbumId((prev) =>
          prev && merged.albums.some((a) => a.id === prev) ? prev : merged.albums[0]?.id || ''
        );

        const pushed = await pushToCloud(clean, {
          albums: merged.albums,
          cards: merged.cards,
          settings: nextSettings,
          mode: 'upsert',
        });
        setLastSyncedAt(pushed.updatedAt);
      } else {
        const pushed = await pushToCloud(clean, {
          albums: localSnap.albums,
          cards: localSnap.cards,
          settings: localSnap.settings,
          mode: 'replace',
        });
        setLastSyncedAt(pushed.updatedAt);
      }

      saveSyncCode(clean);
      setSyncCode(clean);
    } finally {
      setCloudSyncing(false);
    }
  };

  const handleSyncCloudNow = async (): Promise<void> => {
    if (!syncCode) return;
    await handleConnectCloudCode(syncCode);
  };

  const handleDisconnectCloud = () => {
    saveSyncCode('');
    setLastSyncTime('');
    setSyncCode('');
    setLastSyncedAt('');
    setCloudError('');
  };

  const currency: Currency = settings.currency || 'EUR';

  const totalValue = useMemo(
    () => cards.reduce((sum, c) => sum + getCardTotalValue(c, currency), 0),
    [cards, currency]
  );

  const activeAlbum = useMemo(
    () => albums.find((a) => a.id === activeAlbumId) || albums[0] || null,
    [albums, activeAlbumId]
  );

  const inspectedCard = useMemo(
    () => (inspectedCardId ? cards.find((c) => c.id === inspectedCardId) || null : null),
    [cards, inspectedCardId]
  );

  const handleToggleCurrency = async () => {
    const next: Currency = currency === 'EUR' ? 'USD' : 'EUR';
    const nextSettings = { ...settings, currency: next };
    setSettings(nextSettings);
    try {
      const res = await api.updateSettings({ currency: next });
      setSettings(res.settings);
      scheduleCloudPush({ settings: res.settings });
    } catch {
      // Keep local choice if network fails transiently
    }
  };

  const handleCreateAlbum = async (payload: {
    name: string;
    description: string;
    theme: AlbumTheme;
  }) => {
    const created = await api.createAlbum(payload);
    const nextAlbums = [...albums, created];
    setAlbums(nextAlbums);
    setActiveAlbumId(created.id);
    scheduleCloudPush({ albums: nextAlbums });
  };

  const handleUpdateAlbum = async (
    id: string,
    payload: { name: string; description: string; theme: AlbumTheme }
  ) => {
    const updated = await api.updateAlbum(id, payload);
    const nextAlbums = albums.map((a) => (a.id === id ? updated : a));
    setAlbums(nextAlbums);
    scheduleCloudPush({ albums: nextAlbums });
  };

  const handleDeleteAlbum = async (id: string) => {
    const res = await api.deleteAlbum(id);
    const nextAlbums = albums.filter((a) => a.id !== id);
    const nextCards = cards.map((c) => (c.albumId === id ? { ...c, albumId: res.reassignedTo } : c));
    setAlbums(nextAlbums);
    setCards(nextCards);
    if (activeAlbumId === id) {
      setActiveAlbumId(res.reassignedTo);
    }
    scheduleCloudPush({ albums: nextAlbums, cards: nextCards });
  };

  const handleCardAdded = (card: CardEntry) => {
    const nextCards = [card, ...cards];
    setCards(nextCards);
    setActiveAlbumId(card.albumId);
    setActiveTab('binder');
    scheduleCloudPush({ cards: nextCards });
  };

  const handleCardUpdated = (updated: CardEntry) => {
    const nextCards = cards.map((c) => (c.id === updated.id ? updated : c));
    setCards(nextCards);
    scheduleCloudPush({ cards: nextCards });
  };

  const handleCardDeleted = (cardId: string) => {
    const nextCards = cards.filter((c) => c.id !== cardId);
    setCards(nextCards);
    scheduleCloudPush({ cards: nextCards });
  };

  const handleRefreshAll = async () => {
    const res = await api.refreshAllPrices();
    setCards(res.cards);
    const nowIso = new Date().toISOString();
    savePriceRefreshTime(nowIso);
    setLastPriceRefreshAt(nowIso);
    scheduleCloudPush({ cards: res.cards });
    return res.updated;
  };

  const handleSeedDemo = async () => {
    if (!activeAlbum) return;
    const res = await api.seedDemoCards(activeAlbum.id);
    setCards(res.cards);
    scheduleCloudPush({ cards: res.cards });
  };

  return (
    <div
      className="min-h-[100dvh] flex flex-col"
      style={{ paddingBottom: 'calc(5.25rem + env(safe-area-inset-bottom))' }}
    >
      <TopBar
        totalValue={totalValue}
        cardCount={cards.length}
        currency={currency}
        darkMode={darkMode}
        showInstallButton={!isInstalled}
        cloudConnected={Boolean(syncCode && cloudAvailable)}
        cloudSyncing={cloudSyncing}
        onInstallApp={handleInstallClick}
        onToggleDark={() => setDarkMode((d) => !d)}
        onToggleCurrency={handleToggleCurrency}
        onOpenSettings={() => setSettingsOpen(true)}
        onGoHome={() => setActiveTab('binder')}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 pt-3 pb-6">
        {hasUpdate && (
          <div className="mb-4 soft-pill rounded-2xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
            <span className="font-semibold">È disponibile una nuova versione di PokéBinder</span>
            <button
              type="button"
              onClick={() => applyAppUpdate()}
              className="soft-btn-primary px-3.5 py-1 rounded-full font-bold shrink-0"
            >
              Aggiorna ora
            </button>
          </div>
        )}
        {loading ? (
          <div className="binder-sheet rounded-3xl p-12 flex flex-col items-center justify-center gap-3 text-sm">
            <Loader2 className="w-7 h-7 animate-spin" style={{ color: 'var(--accent-blue-from)' }} />
            <span style={{ color: 'var(--text-muted)' }}>Apertura del raccoglitore...</span>
          </div>
        ) : loadError ? (
          <div className="binder-sheet rounded-3xl p-8 text-center space-y-4">
            <p className="text-sm font-semibold text-rose-500">{loadError}</p>
            <button
              type="button"
              onClick={loadCollection}
              className="soft-btn-primary px-5 py-2 rounded-full text-xs font-bold"
            >
              Riprova connessione
            </button>
          </div>
        ) : (
          <>
            {activeTab === 'binder' && activeAlbum && (
              <BinderView
                albums={albums}
                activeAlbum={activeAlbum}
                cards={cards}
                currency={currency}
                onChangeAlbum={setActiveAlbumId}
                onInspectCard={(c) => setInspectedCardId(c.id)}
                onOpenScanner={() => setScannerMode('camera')}
                onOpenManualAdd={() => setScannerMode('gallery')}
                onSeedDemo={handleSeedDemo}
              />
            )}

            {activeTab === 'shelf' && (
              <AlbumShelf
                albums={albums}
                cards={cards}
                activeAlbumId={activeAlbumId}
                currency={currency}
                onSelectAlbum={(id) => {
                  setActiveAlbumId(id);
                  setActiveTab('binder');
                }}
                onCreateAlbum={handleCreateAlbum}
                onUpdateAlbum={handleUpdateAlbum}
                onDeleteAlbum={handleDeleteAlbum}
              />
            )}

            {activeTab === 'market' && (
              <MarketView
                albums={albums}
                cards={cards}
                currency={currency}
                autoRefreshingPrices={autoRefreshingPrices}
                lastPriceRefreshAt={lastPriceRefreshAt}
                onInspectCard={(c) => setInspectedCardId(c.id)}
                onRefreshAll={handleRefreshAll}
              />
            )}
          </>
        )}
      </main>

      <BottomNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenScanner={() => setScannerMode('camera')}
        onOpenManualAdd={() => setScannerMode('gallery')}
      />

      {scannerMode && activeAlbum && (
        <ScannerModal
          initialMode={scannerMode}
          albums={albums}
          defaultAlbumId={activeAlbum.id}
          defaultLanguage={settings.language}
          currency={currency}
          hasGeminiKey={settings.hasGeminiKey}
          onClose={() => setScannerMode(null)}
          onCardAdded={handleCardAdded}
        />
      )}

      {inspectedCard && (
        <CardInspectModal
          card={inspectedCard}
          albums={albums}
          currency={currency}
          onClose={() => setInspectedCardId(null)}
          onUpdated={handleCardUpdated}
          onDeleted={handleCardDeleted}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          lanUrls={lanUrls}
          cloudAvailable={cloudAvailable}
          syncCode={syncCode}
          cloudSyncing={cloudSyncing}
          lastSyncedAt={lastSyncedAt}
          cloudError={cloudError}
          onEnableNewCloudSync={handleEnableNewCloudSync}
          onConnectCloudCode={handleConnectCloudCode}
          onSyncCloudNow={handleSyncCloudNow}
          onDisconnectCloud={handleDisconnectCloud}
          onClose={() => setSettingsOpen(false)}
          onSettingsUpdated={(next) => {
            setSettings(next);
            scheduleCloudPush({ settings: next });
          }}
          onCollectionReloaded={async () => {
            await loadCollection();
            scheduleCloudPush();
          }}
        />
      )}

      {installGuideMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'var(--modal-backdrop)', backdropFilter: 'blur(8px)' }}
          onClick={() => setInstallGuideMode(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="binder-sheet w-full max-w-sm rounded-3xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl overflow-hidden soft-pill p-0.5">
                  <img src="/icon-192.png" alt="PokéBinder" className="w-full h-full rounded-[13px]" />
                </div>
                <div>
                  <h3 className="font-display text-base font-extrabold">Installa PokéBinder</h3>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Usala a tutto schermo come un’app nativa
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInstallGuideMode(null)}
                className="soft-pill w-8 h-8 rounded-full flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {installGuideMode === 'ios' ? (
              <ol className="space-y-2.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                <li className="pocket-recess rounded-2xl p-3 flex items-start gap-2.5">
                  <Share className="w-4 h-4 shrink-0 text-blue-500 mt-0.5" />
                  <span>
                    <strong style={{ color: 'var(--text-main)' }}>1.</strong> Tocca il pulsante{' '}
                    <strong style={{ color: 'var(--text-main)' }}>Condividi</strong> nella barra in basso di Safari.
                  </span>
                </li>
                <li className="pocket-recess rounded-2xl p-3 flex items-start gap-2.5">
                  <Smartphone className="w-4 h-4 shrink-0 text-rose-500 mt-0.5" />
                  <span>
                    <strong style={{ color: 'var(--text-main)' }}>2.</strong> Scorri e scegli{' '}
                    <strong style={{ color: 'var(--text-main)' }}>Aggiungi alla schermata Home</strong>, poi{' '}
                    <strong style={{ color: 'var(--text-main)' }}>Aggiungi</strong>.
                  </span>
                </li>
              </ol>
            ) : (
              <div className="pocket-recess rounded-2xl p-3.5 text-xs space-y-2" style={{ color: 'var(--text-muted)' }}>
                <p>
                  Apri il menu del browser (<strong style={{ color: 'var(--text-main)' }}>⋮</strong> in alto a destra su
                  Android Chrome/Edge) e seleziona{' '}
                  <strong style={{ color: 'var(--text-main)' }}>Installa app</strong> oppure{' '}
                  <strong style={{ color: 'var(--text-main)' }}>Aggiungi a schermata Home</strong>.
                </p>
                <p>PokéBinder apparirà con la sua icona e si aprirà a tutto schermo senza barra del browser.</p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setInstallGuideMode(null)}
              className="soft-btn-primary w-full py-2.5 rounded-full text-xs font-bold"
            >
              Ho capito
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
