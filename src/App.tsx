import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from './api';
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
  const [inspectedCardId, setInspectedCardId] = useState<string | null>(null);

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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedCardId, scannerOpen, settingsOpen]);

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
        onToggleDark={() => setDarkMode((d) => !d)}
        onToggleCurrency={handleToggleCurrency}
        onOpenSettings={() => setSettingsOpen(true)}
        onGoHome={() => setActiveTab('binder')}
      />

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 pt-3 pb-6">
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
    </div>
  );
}
