import { useState } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import type { Album, AlbumTheme, CardEntry, Currency } from '../types';
import { ALBUM_THEMES, formatMoney, getCardTotalValue, getPrimaryCardImage } from '../utils/format';

interface AlbumShelfProps {
  albums: Album[];
  cards: CardEntry[];
  activeAlbumId: string;
  currency: Currency;
  onSelectAlbum: (albumId: string) => void;
  onCreateAlbum: (payload: { name: string; description: string; theme: AlbumTheme }) => Promise<void>;
  onUpdateAlbum: (id: string, payload: { name: string; description: string; theme: AlbumTheme }) => Promise<void>;
  onDeleteAlbum: (id: string) => Promise<void>;
}

const THEME_KEYS = Object.keys(ALBUM_THEMES) as AlbumTheme[];

export function AlbumShelf({
  albums,
  cards,
  activeAlbumId,
  currency,
  onSelectAlbum,
  onCreateAlbum,
  onUpdateAlbum,
  onDeleteAlbum,
}: AlbumShelfProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Album | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [theme, setTheme] = useState<AlbumTheme>('crimson');
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setTheme('crimson');
    setModalOpen(true);
  };

  const openEdit = (album: Album, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditing(album);
    setName(album.name);
    setDescription(album.description || '');
    setTheme(album.theme);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      if (editing) {
        await onUpdateAlbum(editing.id, { name: name.trim(), description: description.trim(), theme });
      } else {
        await onCreateAlbum({ name: name.trim(), description: description.trim(), theme });
      }
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight">
            I Miei Raccoglitori
          </h2>
          <p className="text-xs sm:text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Scegli un album fisico da sfogliare o creane uno dedicato a un set
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="soft-btn-primary px-4 py-2 rounded-full text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>Nuovo Album</span>
        </button>
      </div>

      {/* Angled Physical Binder Shelf */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-6 sm:gap-8 pt-2">
        {albums.map((album, index) => {
          const albumCards = cards.filter((c) => c.albumId === album.id);
          const albumValue = albumCards.reduce((acc, c) => acc + getCardTotalValue(c, currency), 0);
          const style = ALBUM_THEMES[album.theme] || ALBUM_THEMES.crimson;
          const previewThumbs = albumCards
            .map((c) => getPrimaryCardImage(c))
            .filter(Boolean)
            .slice(0, 3);
          const isCurrent = album.id === activeAlbumId;

          return (
            <div key={album.id} className="group relative">
              <div
                role="button"
                tabIndex={0}
                onClick={() => onSelectAlbum(album.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectAlbum(album.id);
                  }
                }}
                className="physical-binder aspect-[4/5] w-full p-4 sm:p-5 flex flex-col justify-between cursor-pointer select-none overflow-hidden"
                style={{
                  background: style.coverBg,
                  color: style.textColor,
                  outline: isCurrent ? '2.5px solid var(--accent-blue-from)' : 'none',
                  outlineOffset: '5px',
                }}
              >
                {/* Decorative Clasp Band */}
                <div
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-5 h-12 rounded-l-full opacity-90 shadow-inner"
                  style={{ background: style.bandColor }}
                />

                {/* Spine Stitching Line */}
                <div className="absolute left-3.5 inset-y-4 w-px border-l border-dashed border-white/25 pointer-events-none" />

                <div className="relative z-10 pl-2 flex items-start justify-between gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-widest opacity-80">
                    Vol. {String(index + 1).padStart(2, '0')}
                  </span>

                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <button
                      type="button"
                      onClick={(e) => openEdit(album, e)}
                      aria-label={`Modifica ${album.name}`}
                      className="w-7 h-7 rounded-full flex items-center justify-center bg-black/25 hover:bg-black/40 text-white"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {albums.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (window.confirm(`Eliminare l'album "${album.name}"? Le carte verranno spostate in un altro album.`)) {
                            onDeleteAlbum(album.id);
                          }
                        }}
                        aria-label={`Elimina ${album.name}`}
                        className="w-7 h-7 rounded-full flex items-center justify-center bg-black/25 hover:bg-red-600 text-white"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Title & Mini Real Photo Stack Preview */}
                <div className="relative z-10 pl-2 my-auto space-y-2.5">
                  <div>
                    <h3 className="font-display text-base sm:text-lg font-extrabold leading-tight line-clamp-2">
                      {album.name}
                    </h3>
                    {album.description && (
                      <p className="text-[11px] opacity-80 line-clamp-2 mt-0.5">{album.description}</p>
                    )}
                  </div>

                  {previewThumbs.length > 0 && (
                    <div className="flex -space-x-2 pt-1">
                      {previewThumbs.map((src, i) => (
                        <img
                          key={i}
                          src={src}
                          alt=""
                          className="w-8 h-11 object-cover rounded-[5px] border border-white/70 shadow-md"
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Bottom Stats Pill */}
                <div className="relative z-10 pl-2 flex items-center justify-between gap-2 text-xs">
                  <span
                    className="px-2.5 py-1 rounded-full font-bold tabular-nums"
                    style={{ background: style.badgeBg }}
                  >
                    {formatMoney(albumValue, currency)}
                  </span>
                  <span className="text-[11px] font-semibold opacity-85">
                    {albumCards.length} {albumCards.length === 1 ? 'carta' : 'carte'}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Create / Edit Album Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          style={{ background: 'var(--modal-backdrop)' }}
          onClick={() => setModalOpen(false)}
        >
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="binder-sheet w-full max-w-md rounded-t-3xl sm:rounded-3xl p-5 sm:p-6 space-y-4"
            style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-extrabold">
                {editing ? 'Modifica Raccoglitore' : 'Nuovo Raccoglitore'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="soft-pill w-8 h-8 rounded-full flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Nome dell'album
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Es. Scarlatto & Violetto 151, Set Base..."
                  className="soft-input w-full px-3.5 py-2.5 rounded-2xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Descrizione (opzionale)
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Es. Solo carte Mint in italiano"
                  className="soft-input w-full px-3.5 py-2.5 rounded-2xl text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-2" style={{ color: 'var(--text-muted)' }}>
                  Copertina
                </label>
                <div className="grid grid-cols-5 gap-2">
                  {THEME_KEYS.map((key) => {
                    const t = ALBUM_THEMES[key];
                    const selected = theme === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setTheme(key)}
                        title={t.label}
                        className="aspect-square rounded-2xl transition-transform"
                        style={{
                          background: t.coverBg,
                          transform: selected ? 'scale(1.07)' : 'scale(1)',
                          outline: selected ? '2.5px solid var(--accent-blue-from)' : 'none',
                          outlineOffset: '3px',
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="soft-pill px-4 py-2 rounded-full text-xs font-semibold"
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={saving}
                className="soft-btn-primary px-5 py-2 rounded-full text-xs font-bold disabled:opacity-60"
              >
                {saving ? 'Salvataggio...' : editing ? 'Salva modifiche' : 'Crea Album'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
