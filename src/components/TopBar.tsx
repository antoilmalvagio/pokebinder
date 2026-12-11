import { Cloud, CloudOff, Download, Loader2, Moon, Settings, Sun } from 'lucide-react';
import type { Currency } from '../types';
import { formatMoney } from '../utils/format';

interface TopBarProps {
  totalValue: number;
  cardCount: number;
  currency: Currency;
  darkMode: boolean;
  showInstallButton: boolean;
  cloudConnected: boolean;
  cloudSyncing: boolean;
  onInstallApp: () => void;
  onToggleDark: () => void;
  onToggleCurrency: () => void;
  onOpenSettings: () => void;
  onGoHome: () => void;
}

export function TopBar({
  totalValue,
  cardCount,
  currency,
  darkMode,
  showInstallButton,
  cloudConnected,
  cloudSyncing,
  onInstallApp,
  onToggleDark,
  onToggleCurrency,
  onOpenSettings,
  onGoHome,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 backdrop-blur-md">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pt-3 pb-2.5 flex items-center justify-between gap-3">
        {/* Brand Identity */}
        <button
          type="button"
          onClick={onGoHome}
          className="flex items-center gap-2.5 group focus:outline-none text-left"
        >
          <div className="w-10 h-10 rounded-2xl overflow-hidden soft-pill p-0.5 shrink-0 transition-transform group-hover:scale-105">
            <img
              src="/pokebinder-icon.jpg"
              alt="PokéBinder"
              className="w-full h-full object-cover rounded-[13px]"
            />
          </div>
          <div className="leading-tight">
            <h1 className="font-display text-base sm:text-lg font-extrabold tracking-tight">
              PokéBinder
            </h1>
            <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              {cardCount} {cardCount === 1 ? 'carta' : 'carte'} in archivio
            </p>
          </div>
        </button>

        {/* Quiet Valuation & Tactile Controls */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleCurrency}
            title="Cambia valuta EUR / USD"
            className="soft-pill soft-pill-interactive px-3 sm:px-3.5 py-1.5 rounded-full flex items-center gap-2 text-xs sm:text-sm"
          >
            <span className="hidden sm:inline font-medium" style={{ color: 'var(--text-muted)' }}>
              Valore
            </span>
            <span className="font-bold tabular-nums">{formatMoney(totalValue, currency)}</span>
            <span
              className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full"
              style={{
                background: 'var(--pocket-bg)',
                color: 'var(--text-muted)',
              }}
            >
              {currency}
            </span>
          </button>

          {showInstallButton && (
            <button
              type="button"
              onClick={onInstallApp}
              title="Installa PokéBinder come app sul telefono o PC"
              className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5"
              style={{ color: 'var(--accent-blue-from)' }}
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Installa App</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={cloudConnected ? 'Cloud Sync attivo' : 'Configura Cloud Sync'}
            title={
              cloudConnected
                ? cloudSyncing
                  ? 'Sincronizzazione Cloudflare in corso...'
                  : 'Cloudflare Sync attivo — clicca per gestire'
                : 'Attiva Cloudflare Cloud Sync'
            }
            className="soft-pill soft-pill-interactive w-9 h-9 rounded-full flex items-center justify-center relative"
            style={{ color: cloudConnected ? '#10b981' : 'var(--text-muted)' }}
          >
            {cloudSyncing ? (
              <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--accent-blue-from)' }} />
            ) : cloudConnected ? (
              <>
                <Cloud className="w-4 h-4" />
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900" />
              </>
            ) : (
              <CloudOff className="w-4 h-4 opacity-70" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleDark}
            aria-label={darkMode ? 'Attiva modalità chiara' : 'Attiva modalità scura'}
            title={darkMode ? 'Modalità Chiara (Perla)' : 'Modalità Scura (Velluto)'}
            className="soft-pill soft-pill-interactive w-9 h-9 rounded-full flex items-center justify-center"
            style={{ color: 'var(--text-main)' }}
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-slate-600" />}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Impostazioni"
            title="Impostazioni, AI Vision e Wi-Fi"
            className="soft-pill soft-pill-interactive w-9 h-9 rounded-full flex items-center justify-center"
            style={{ color: 'var(--text-muted)' }}
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
