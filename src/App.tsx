import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Share, Smartphone, X } from 'lucide-react';
import { api } from './api';
import { applyAppUpdate, usePwaInstall } from './hooks/usePwaInstall';
import type { Album, AlbumTheme, AppSettings, CardEntry, Currency } from './types';
import { getCardTotalValue } from './utils/format';
import { TopBar } from './components/TopBar';
import { BottomNav, type MainTab } from './components/BottomNav';
import { BinderView } from './components/BinderView';
import { AlbumShelf } from './components/AlbumShelf';
import { MarketView } from './components/MarketView';
import { ScannerModal } from './components/ScannerModal';
import { CardInspectModal } from './components/CardInspectModal';
import { SettingsModal } from './components/SettingsModal';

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

  const [scannerOpen, setScannerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [installGuideMode, setInstallGuideMode] = useState<'ios' | 'manual' | null>(null);
  const [inspectedCardId, setInspectedCardId] = useState<string | null>(null);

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
        else if (scannerOpen) setScannerOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (installGuideMode) setInstallGuideMode(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedCardId, scannerOpen, settingsOpen, installGuideMode]);

  const loadCollection = useCallback(async () => {
    setLoadError('');
    try {
      const [col, info] = await Promise.all([api.getCollection(), api.getInfo()]);
      setAlbums(col.albums);
      setCards(col.cards);
      setSettings(col.settings);
      setLanUrls(info.lanUrls || []);
      setActiveAlbumId((prev) =>
        prev && col.albums.some((a) => a.id === prev) ? prev : col.albums[0]?.id || ''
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
  }, [loadCollection]);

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
    setSettings((s) => ({ ...s, currency: next }));
    try {
      const res = await api.updateSettings({ currency: next });
      setSettings(res.settings);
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
    setAlbums((prev) => [...prev, created]);
    setActiveAlbumId(created.id);
  };

  const handleUpdateAlbum = async (
    id: string,
    payload: { name: string; description: string; theme: AlbumTheme }
  ) => {
    const updated = await api.updateAlbum(id, payload);
    setAlbums((prev) => prev.map((a) => (a.id === id ? updated : a)));
  };

  const handleDeleteAlbum = async (id: string) => {
    const res = await api.deleteAlbum(id);
    setAlbums((prev) => prev.filter((a) => a.id !== id));
    setCards((prev) =>
      prev.map((c) => (c.albumId === id ? { ...c, albumId: res.reassignedTo } : c))
    );
    if (activeAlbumId === id) {
      setActiveAlbumId(res.reassignedTo);
    }
  };

  const handleCardAdded = (card: CardEntry) => {
    setCards((prev) => [card, ...prev]);
    setActiveAlbumId(card.albumId);
    setActiveTab('binder');
  };

  const handleCardUpdated = (updated: CardEntry) => {
    setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  };

  const handleCardDeleted = (cardId: string) => {
    setCards((prev) => prev.filter((c) => c.id !== cardId));
  };

  const handleRefreshAll = async () => {
    const res = await api.refreshAllPrices();
    setCards(res.cards);
    return res.updated;
  };

  const handleSeedDemo = async () => {
    if (!activeAlbum) return;
    const res = await api.seedDemoCards(activeAlbum.id);
    setCards(res.cards);
  };

  return (
    <div className="min-h-screen flex flex-col pb-24">
      <TopBar
        totalValue={totalValue}
        cardCount={cards.length}
        currency={currency}
        darkMode={darkMode}
        showInstallButton={!isInstalled}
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
                onOpenScanner={() => setScannerOpen(true)}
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
        onOpenScanner={() => setScannerOpen(true)}
      />

      {scannerOpen && activeAlbum && (
        <ScannerModal
          albums={albums}
          defaultAlbumId={activeAlbum.id}
          defaultLanguage={settings.language}
          currency={currency}
          hasGeminiKey={settings.hasGeminiKey}
          onClose={() => setScannerOpen(false)}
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
          onClose={() => setSettingsOpen(false)}
          onSettingsUpdated={setSettings}
          onCollectionReloaded={loadCollection}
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
