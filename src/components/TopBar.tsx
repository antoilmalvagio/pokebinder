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
    <header
      className="sticky top-0 z-30 border-b"
      style={{
        backgroundColor: 'var(--header-bg)',
        borderColor: 'var(--divider)',
        paddingTop: 'env(safe-area-inset-top)',
      }}
    >
      <div className="max-w-5xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
        {/* Compact Brand Identity */}
        <button
          type="button"
          onClick={onGoHome}
          className="flex items-center gap-2 min-w-0 focus:outline-none text-left shrink-0"
        >
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl overflow-hidden soft-pill p-0.5 shrink-0">
            <img
              src="/pokebinder-icon.jpg"
              alt="PokéBinder"
              decoding="async"
              className="w-full h-full object-cover rounded-[9px]"
            />
          </div>
          <div className="leading-tight min-w-0">
            <h1 className="font-display text-sm sm:text-base font-extrabold tracking-tight truncate">
              PokéBinder
            </h1>
            <p className="text-[10px] sm:text-[11px] font-medium truncate" style={{ color: 'var(--text-muted)' }}>
              {cardCount} {cardCount === 1 ? 'carta' : 'carte'}
            </p>
          </div>
        </button>

        {/* Right Controls — engineered to fit cleanly on 360px Android screens */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleCurrency}
            title="Cambia valuta EUR / USD"
            className="soft-pill soft-pill-interactive px-2.5 sm:px-3 py-1.5 rounded-full flex items-center gap-1.5 text-xs sm:text-sm"
          >
            <span className="font-extrabold tabular-nums">{formatMoney(totalValue, currency)}</span>
            <span
              className="hidden sm:inline text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full"
              style={{ background: 'var(--pocket-bg)', color: 'var(--text-muted)' }}
            >
              {currency}
            </span>
          </button>

          {showInstallButton && (
            <button
              type="button"
              onClick={onInstallApp}
              title="Installa PokéBinder sul telefono"
              className="hidden sm:inline-flex soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-bold items-center gap-1.5"
              style={{ color: 'var(--accent-blue-from)' }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Installa</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={cloudConnected ? 'Cloud Sync attivo' : 'Configura Cloud Sync'}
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
            className="soft-pill soft-pill-interactive w-9 h-9 rounded-full flex items-center justify-center"
            style={{ color: 'var(--text-main)' }}
          >
            {darkMode ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-slate-600" />}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Impostazioni"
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
