import { BookOpen, Camera, Layers, PlusCircle, TrendingUp } from 'lucide-react';

export type MainTab = 'binder' | 'shelf' | 'market';

interface BottomNavProps {
  activeTab: MainTab;
  onSelectTab: (tab: MainTab) => void;
  onOpenScanner: () => void;
  onOpenManualAdd: () => void;
}

export function BottomNav({
  activeTab,
  onSelectTab,
  onOpenScanner,
  onOpenManualAdd,
}: BottomNavProps) {
  return (
    <>
      {/* Native Android Edge-to-Edge Docked Bottom Bar (< 640px) */}
      <nav
        aria-label="Navigazione mobile"
        className="sm:hidden fixed bottom-0 inset-x-0 z-30 border-t"
        style={{
          backgroundColor: 'var(--nav-bg)',
          borderColor: 'var(--divider)',
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        <div className="grid grid-cols-5 h-16 items-center px-0.5">
          <button
            type="button"
            onClick={() => onSelectTab('binder')}
            className="flex flex-col items-center justify-center gap-1 h-full active:scale-95 transition-transform"
            style={{ color: activeTab === 'binder' ? 'var(--accent-blue-from)' : 'var(--text-muted)' }}
          >
            <span
              className={`px-2.5 py-1 rounded-full flex items-center justify-center ${
                activeTab === 'binder' ? 'soft-btn-primary' : ''
              }`}
            >
              <Layers className="w-4 h-4" />
            </span>
            <span className="text-[10px] font-bold leading-none">Collezione</span>
          </button>

          <button
            type="button"
            onClick={onOpenManualAdd}
            className="flex flex-col items-center justify-center gap-1 h-full active:scale-95 transition-transform"
            style={{ color: 'var(--accent-blue-from)' }}
          >
            <span className="soft-pill px-2.5 py-1 rounded-full flex items-center justify-center">
              <PlusCircle className="w-4 h-4" />
            </span>
            <span className="text-[10px] font-extrabold leading-none">Aggiungi</span>
          </button>

          <button
            type="button"
            onClick={onOpenScanner}
            className="flex flex-col items-center justify-center gap-1 h-full active:scale-95 transition-transform"
            style={{ color: 'var(--accent-red-from)' }}
          >
            <span className="soft-btn-crimson px-3 py-1 rounded-full flex items-center justify-center">
              <Camera className="w-4 h-4" />
            </span>
            <span className="text-[10px] font-extrabold leading-none">Scansiona</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('shelf')}
            className="flex flex-col items-center justify-center gap-1 h-full active:scale-95 transition-transform"
            style={{ color: activeTab === 'shelf' ? 'var(--accent-blue-from)' : 'var(--text-muted)' }}
          >
            <span
              className={`px-2.5 py-1 rounded-full flex items-center justify-center ${
                activeTab === 'shelf' ? 'soft-btn-primary' : ''
              }`}
            >
              <BookOpen className="w-4 h-4" />
            </span>
            <span className="text-[10px] font-bold leading-none">Album</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('market')}
            className="flex flex-col items-center justify-center gap-1 h-full active:scale-95 transition-transform"
            style={{ color: activeTab === 'market' ? 'var(--accent-blue-from)' : 'var(--text-muted)' }}
          >
            <span
              className={`px-2.5 py-1 rounded-full flex items-center justify-center ${
                activeTab === 'market' ? 'soft-btn-primary' : ''
              }`}
            >
              <TrendingUp className="w-4 h-4" />
            </span>
            <span className="text-[10px] font-bold leading-none">Prezzi</span>
          </button>
        </div>
      </nav>

      {/* Desktop Floating Tactile Capsule Bar (>= 640px) */}
      <nav
        aria-label="Navigazione desktop"
        className="hidden sm:flex fixed bottom-4 inset-x-0 z-30 justify-center px-4 pointer-events-none"
      >
        <div className="soft-pill rounded-full p-1.5 inline-flex items-center gap-1.5 pointer-events-auto">
          <button
            type="button"
            onClick={() => onSelectTab('binder')}
            className={`px-4 py-2 rounded-full text-sm font-semibold inline-flex items-center gap-1.5 ${
              activeTab === 'binder' ? 'soft-btn-primary' : 'hover:opacity-80'
            }`}
            style={activeTab === 'binder' ? undefined : { color: 'var(--text-muted)' }}
          >
            <Layers className="w-4 h-4" />
            <span>Collezione</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('shelf')}
            className={`px-4 py-2 rounded-full text-sm font-semibold inline-flex items-center gap-1.5 ${
              activeTab === 'shelf' ? 'soft-btn-primary' : 'hover:opacity-80'
            }`}
            style={activeTab === 'shelf' ? undefined : { color: 'var(--text-muted)' }}
          >
            <BookOpen className="w-4 h-4" />
            <span>Album</span>
          </button>

          <button
            type="button"
            onClick={onOpenManualAdd}
            className="soft-pill soft-pill-interactive px-4 py-2 rounded-full text-sm font-bold inline-flex items-center gap-1.5"
            style={{ color: 'var(--accent-blue-from)' }}
          >
            <PlusCircle className="w-4 h-4" />
            <span>Cerca / Aggiungi</span>
          </button>

          <button
            type="button"
            onClick={onOpenScanner}
            className="soft-btn-crimson px-5 py-2 rounded-full text-sm font-bold inline-flex items-center gap-1.5 mx-0.5"
          >
            <Camera className="w-4 h-4" />
            <span>Scansiona</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('market')}
            className={`px-4 py-2 rounded-full text-sm font-semibold inline-flex items-center gap-1.5 ${
              activeTab === 'market' ? 'soft-btn-primary' : 'hover:opacity-80'
            }`}
            style={activeTab === 'market' ? undefined : { color: 'var(--text-muted)' }}
          >
            <TrendingUp className="w-4 h-4" />
            <span>Prezzi</span>
          </button>
        </div>
      </nav>
    </>
  );
}
