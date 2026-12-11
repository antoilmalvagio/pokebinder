import { useRef, useState } from 'react';
import {
  Check,
  Download,
  KeyRound,
  RefreshCw,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import { applyAppUpdate, checkForAppUpdate, CURRENT_BUILD_VERSION } from '../hooks/usePwaInstall';
import type { AppSettings, CardLanguage, Currency } from '../types';
import { LANGUAGE_LABELS } from '../utils/format';

interface SettingsModalProps {
  settings: AppSettings;
  lanUrls: string[];
  onClose: () => void;
  onSettingsUpdated: (settings: AppSettings) => void;
  onCollectionReloaded: () => Promise<void>;
}

export function SettingsModal({
  settings,
  lanUrls,
  onClose,
  onSettingsUpdated,
  onCollectionReloaded,
}: SettingsModalProps) {
  const importRef = useRef<HTMLInputElement>(null);

  const [currency, setCurrency] = useState<Currency>(settings.currency);
  const [language, setLanguage] = useState<CardLanguage>(settings.language);
  const [geminiKey, setGeminiKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatus('');
    try {
      const payload: { currency: Currency; language: CardLanguage; geminiApiKey?: string } = {
        currency,
        language,
      };
      if (geminiKey.trim()) {
        payload.geminiApiKey = geminiKey.trim();
      }
      const res = await api.updateSettings(payload);
      onSettingsUpdated(res.settings);
      setGeminiKey('');
      setStatus('Impostazioni salvate!');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Errore salvataggio');
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    const res = await api.updateSettings({ geminiApiKey: '' });
    onSettingsUpdated(res.settings);
    setStatus('Chiave AI rimossa: attivo OCR locale gratuito.');
  };

  const handleImport = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await api.importBackup(parsed);
      await onCollectionReloaded();
      setStatus('Backup importato con successo!');
    } catch {
      setStatus('File JSON non valido.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto"
      style={{ background: 'var(--modal-backdrop)', backdropFilter: 'blur(8px)' }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="binder-sheet w-full max-w-lg rounded-3xl p-6 space-y-5 my-auto"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-extrabold">Impostazioni PokéBinder</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            className="soft-pill w-8 h-8 rounded-full flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                Valuta Predefinita
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as Currency)}
                className="soft-input w-full px-3 py-2 rounded-xl text-sm"
              >
                <option value="EUR">EUR (€ · Cardmarket)</option>
                <option value="USD">USD ($ · TCGplayer)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                Lingua Catalogo Carte
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as CardLanguage)}
                className="soft-input w-full px-3 py-2 rounded-xl text-sm"
              >
                {(Object.keys(LANGUAGE_LABELS) as CardLanguage[]).map((l) => (
                  <option key={l} value={l}>
                    {LANGUAGE_LABELS[l]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Optional Gemini Vision Key */}
          <div className="pocket-recess rounded-2xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                <span>AI Vision (Gemini API — Opzionale)</span>
              </div>
              {settings.hasGeminiKey && (
                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                  <Check className="w-3 h-3" /> Attiva
                </span>
              )}
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Senza chiave funziona comunque subito con <strong>OCR locale gratuito</strong>. Aggiungendo una
              Gemini API Key gratuita (Google AI Studio), il riconoscimento da foto diventa istantaneo anche con
              riflessi holo, carte vintage o giapponesi.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder={settings.hasGeminiKey ? '•••••••••••••••• (già salvata)' : 'Incolla Gemini API Key...'}
                className="soft-input flex-1 px-3 py-2 rounded-xl text-xs font-mono"
              />
              {settings.hasGeminiKey && (
                <button
                  type="button"
                  onClick={handleClearKey}
                  className="soft-pill px-3 py-2 rounded-xl text-xs font-semibold text-rose-500"
                >
                  Rimuovi
                </button>
              )}
            </div>
          </div>

          {/* Smartphone Wi-Fi Scan Box */}
          {lanUrls.length > 0 && (
            <div className="pocket-recess rounded-2xl p-3.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Smartphone className="w-3.5 h-3.5 text-blue-500" />
                <span>Apri dal Telefono (stesso Wi-Fi)</span>
              </div>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Apri questo indirizzo dal browser del telefono per fotografare le carte direttamente nell’album sul PC:
              </p>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {lanUrls.map((url) => (
                  <code
                    key={url}
                    className="font-mono text-xs px-2.5 py-1 rounded-lg select-all"
                    style={{ background: 'var(--surface-pill)' }}
                  >
                    {url}
                  </code>
                ))}
              </div>
            </div>
          )}

          {/* App Version & Manual Update Button */}
          <div className="pocket-recess rounded-2xl p-3 flex items-center justify-between gap-2 text-xs">
            <div>
              <div className="font-bold">Versione App: {CURRENT_BUILD_VERSION}</div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Controlla o forza l’aggiornamento all’ultima release
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                setStatus('Verifica aggiornamenti in corso...');
                const found = await checkForAppUpdate();
                if (found) {
                  await applyAppUpdate();
                } else {
                  setStatus('Hai già l’ultima versione disponibile!');
                }
              }}
              className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Aggiorna</span>
            </button>
          </div>

          {/* Backup Export / Import */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const json = await api.exportBackupJson();
                  const blob = new Blob([json], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'pokebinder-backup.json';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="soft-pill soft-pill-interactive px-3.5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Esporta JSON</span>
              </button>
              <input
                ref={importRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleImport(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => importRef.current?.click()}
                className="soft-pill soft-pill-interactive px-3.5 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Importa</span>
              </button>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="soft-btn-primary px-5 py-2 rounded-full text-xs font-bold disabled:opacity-60"
            >
              {saving ? 'Salvataggio...' : 'Salva'}
            </button>
          </div>

          {status && (
            <div className="text-xs font-semibold" style={{ color: 'var(--accent-blue-from)' }}>
              {status}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
