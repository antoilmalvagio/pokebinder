import { BookOpen, Camera, Grid3X3, TrendingUp } from 'lucide-react';

export type MainTab = 'binder' | 'shelf' | 'market';

interface BottomNavProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
  onOpenScanner: () => void;
}

export function BottomNav({ activeTab, onSelectTab, onOpenScanner }: BottomNavProps) {
  return (
    <nav
      aria-label="Navigazione principale"
      className="fixed bottom-4 inset-x-0 z-30 flex justify-center px-4 pointer-events-none"
    >
      <div className="soft-pill rounded-full p-1.5 inline-flex items-center gap-1 sm:gap-1.5 pointer-events-auto">
        <button
          type="button"
          onClick={() => onSelectTab('binder')}
          className={`px-3.5 sm:px-4 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition ${
            activeTab === 'binder' ? 'soft-btn-primary' : 'hover:opacity-80'
          }`}
          style={activeTab === 'binder' ? undefined : { color: 'var(--text-muted)' }}
        >
          <Grid3X3 className="w-4 h-4" />
          <span>Raccoglitore</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('shelf')}
          className={`px-3.5 sm:px-4 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition ${
            activeTab === 'shelf' ? 'soft-btn-primary' : 'hover:opacity-80'
          }`}
          style={activeTab === 'shelf' ? undefined : { color: 'var(--text-muted)' }}
        >
          <BookOpen className="w-4 h-4" />
          <span>Album</span>
        </button>

        <button
          type="button"
          onClick={onOpenScanner}
          className="soft-btn-crimson px-4 sm:px-5 py-2 rounded-full text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 mx-0.5"
        >
          <Camera className="w-4 h-4" />
          <span>Carica Foto</span>
        </button>

        <button
          type="button"
          onClick={() => onSelectTab('market')}
          className={`px-3.5 sm:px-4 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition ${
            activeTab === 'market' ? 'soft-btn-primary' : 'hover:opacity-80'
          }`}
          style={activeTab === 'market' ? undefined : { color: 'var(--text-muted)' }}
        >
          <TrendingUp className="w-4 h-4" />
          <span className="hidden xs:inline sm:inline">Prezzi</span>
        </button>
      </div>
    </nav>
  );
}
