import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Flashlight,
  Images,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  SwitchCamera,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  Album,
  CardCondition,
  CardEntry,
  CardLanguage,
  CardVariant,
  Currency,
} from '../types';
import { CONDITION_LABELS, formatMoney, LANGUAGE_LABELS, VARIANT_LABELS } from '../utils/format';
import { rankCandidatesVisually, type RankedSearchResult } from '../utils/visualMatch';

interface ScannerModalProps {
  albums: Album[];
  defaultAlbumId: string;
  defaultLanguage: CardLanguage;
  currency: Currency;
  hasGeminiKey: boolean;
  onClose: () => void;
  onCardAdded: (card: CardEntry) => void;
}

type InputMode = 'camera' | 'gallery';
type ScanStage = 'capture' | 'analyzing' | 'confirm';

export function ScannerModal({
  albums,
  defaultAlbumId,
  defaultLanguage,
  currency,
  hasGeminiKey,
  onClose,
  onCardAdded,
}: ScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameContainerRef = useRef<HTMLDivElement>(null);
  const guideBoxRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [inputMode, setInputMode] = useState<InputMode>('camera');
  const [stage, setStage] = useState<ScanStage>('capture');

  // Live camera state
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  // Captured photo & recognition state
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [engineBadge, setEngineBadge] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [searchNumber, setSearchNumber] = useState('');
  const [searchLang, setSearchLang] = useState<CardLanguage>(defaultLanguage);
  const [searching, setSearching] = useState(false);
  const [matches, setMatches] = useState<RankedSearchResult[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<RankedSearchResult | null>(null);
  const [showAlternatives, setShowAlternatives] = useState(false);

  // Editable details before confirming
  const [manualName, setManualName] = useState('');
  const [manualSet, setManualSet] = useState('');
  const [manualLocalId, setManualLocalId] = useState('');
  const [albumId, setAlbumId] = useState(defaultAlbumId);
  const [variant, setVariant] = useState<CardVariant>('normal');
  const [condition, setCondition] = useState<CardCondition>('NM');
  const [quantity, setQuantity] = useState(1);
  const [purchasePrice, setPurchasePrice] = useState('');

  const [saving, setSaving] = useState(false);
  const [addedCount, setAddedCount] = useState(0);
  const [lastAddedToast, setLastAddedToast] = useState('');
  const [error, setError] = useState('');

  // Pre-warm local OCR worker silently while the user aims the camera
  useEffect(() => {
    if (!hasGeminiKey) {
      import('../utils/ocr')
        .then((mod) => mod.prewarmOcrWorker())
        .catch(() => undefined);
    }
  }, [hasGeminiKey]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setTorchSupported(false);
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(async () => {
    stopCamera();
    setCameraError('');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Fotocamera live non supportata da questo browser o contesto non HTTPS. Usa "Galleria" qui sopra.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => undefined);
      }

      const track = stream.getVideoTracks()[0];
      const caps = track?.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean };
      setTorchSupported(Boolean(caps?.torch));
      setCameraReady(true);
    } catch (err) {
      const msg = err instanceof Error ? err.name : '';
      if (msg === 'NotAllowedError' || msg === 'PermissionDeniedError') {
        setCameraError(
          'Permesso fotocamera negato. Abilitalo dalle impostazioni del browser oppure usa "Galleria".'
        );
      } else if (msg === 'NotFoundError' || msg === 'DevicesNotFoundError') {
        setCameraError('Nessuna fotocamera trovata su questo dispositivo. Puoi caricare una foto dalla Galleria.');
      } else {
        setCameraError('Impossibile avviare la fotocamera live. Prova a ricaricare o carica dalla Galleria.');
      }
    }
  }, [facingMode, stopCamera]);

  useEffect(() => {
    if (inputMode === 'camera' && stage === 'capture') {
      startCamera();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [inputMode, stage, startCamera, stopCamera]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // Torch unsupported on this hardware
    }
  };

  const applyCandidate = (item: RankedSearchResult) => {
    setSelectedMatch(item);
    setManualName(item.name);
    setManualSet(item.setName);
    setManualLocalId(item.localId);
    if (item.variants?.holo && !item.variants?.normal) {
      setVariant('holo');
    }
  };

  const runSearchAndVisualRank = async (
    q: string,
    num: string,
    lang: CardLanguage,
    previewUrlForVisualRank: string
  ): Promise<RankedSearchResult[]> => {
    if (!q.trim() && !num.trim()) return [];
    setSearching(true);
    setError('');
    try {
      const res = await api.searchTcg({ q: q.trim(), localId: num.trim(), lang });
      let list: RankedSearchResult[] = res.results;

      if (previewUrlForVisualRank && list.length > 1) {
        setStatusMessage('Confronto visivo dell’artwork (RGB pHash)...');
        list = await rankCandidatesVisually(previewUrlForVisualRank, list);
      }

      setMatches(list);
      if (list.length > 0) {
        applyCandidate(list[0]);
      } else {
        setSelectedMatch(null);
      }
      return list;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore ricerca su TCGdex');
      return [];
    } finally {
      setSearching(false);
    }
  };

  const processCapturedFile = async (file: File) => {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    const nextUrl = URL.createObjectURL(file);
    setPhotoFile(file);
    setPhotoPreviewUrl(nextUrl);
    setError('');
    setShowAlternatives(false);
    setMatches([]);
    setSelectedMatch(null);
    setStage('analyzing');

    try {
      // Engine 1: Gemini Vision (if configured in settings)
      if (hasGeminiKey) {
        setStatusMessage('Riconoscimento carta con Gemini Vision...');
        const aiRes = await api.recognizePhoto(file, searchLang);
        if (aiRes.engine === 'gemini-vision' && aiRes.extracted) {
          const ex = aiRes.extracted;
          if (ex.name) {
            setSearchQuery(ex.name);
            setManualName(ex.name);
          }
          if (ex.localId) {
            setSearchNumber(String(ex.localId));
            setManualLocalId(String(ex.localId));
          }
          if (ex.setName) setManualSet(ex.setName);
          if (ex.language) setSearchLang(ex.language);
          if (ex.variant) setVariant(ex.variant);
          if (ex.estimatedCondition) setCondition(ex.estimatedCondition);

          let ranked: RankedSearchResult[] = aiRes.matches || [];
          if (ranked.length > 1) {
            setStatusMessage('Confronto visivo delle edizioni...');
            ranked = await rankCandidatesVisually(nextUrl, ranked);
          }
          setMatches(ranked);
          if (ranked.length > 0) applyCandidate(ranked[0]);
          setEngineBadge('AI Vision + Match Visivo');
          setStage('confirm');
          return;
        }
      }

      // Engine 2: Open-source 3-Zone OCR + RGB Perceptual Hash Visual Matching
      setStatusMessage('Lettura nome e numero edizione...');
      const { runLocalCardOcr } = await import('../utils/ocr');
      const ocr = await runLocalCardOcr(file, (msg) => setStatusMessage(msg));

      setSearchQuery(ocr.guessedName);
      setSearchNumber(ocr.guessedNumber);
      setManualName(ocr.guessedName);
      setManualLocalId(ocr.guessedNumber);

      if (ocr.guessedName || ocr.guessedNumber) {
        setStatusMessage('Ricerca edizioni e prezzi su TCGdex...');
        const found = await runSearchAndVisualRank(ocr.guessedName, ocr.guessedNumber, searchLang, nextUrl);
        setEngineBadge(found.length > 0 ? 'OCR + RGB pHash Open-Source' : 'OCR Locale');
        if (found.length === 0) {
          setShowAlternatives(true);
        }
      } else {
        setEngineBadge('Foto acquisita — cerca per nome');
        setShowAlternatives(true);
      }

      setStage('confirm');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore analisi della foto');
      setShowAlternatives(true);
      setStage('confirm');
    }
  };

  /**
   * Captures the exact 5:7 card area aligned inside the live viewfinder guide,
   * accounting accurately for video object-cover scaling so the saved card photo
   * has clean card borders without desk clutter!
   */
  const handleShutterCapture = async () => {
    const video = videoRef.current;
    const container = frameContainerRef.current;
    const guide = guideBoxRef.current;
    if (!video || !container || !guide || video.videoWidth === 0 || video.videoHeight === 0) {
      return;
    }

    const vW = video.videoWidth;
    const vH = video.videoHeight;
    const cRect = container.getBoundingClientRect();
    const gRect = guide.getBoundingClientRect();

    // Calculate how object-cover maps video pixels onto the container
    const scale = Math.max(cRect.width / vW, cRect.height / vH);
    const renderedW = vW * scale;
    const renderedH = vH * scale;
    const offsetX = (renderedW - cRect.width) / 2;
    const offsetY = (renderedH - cRect.height) / 2;

    const cropX = Math.max(0, (gRect.left - cRect.left + offsetX) / scale);
    const cropY = Math.max(0, (gRect.top - cRect.top + offsetY) / scale);
    const cropW = Math.min(vW - cropX, gRect.width / scale);
    const cropH = Math.min(vH - cropY, gRect.height / scale);

    // Output crisp standard 5:7 trading card photo (750 x 1050)
    const outCanvas = document.createElement('canvas');
    outCanvas.width = 750;
    outCanvas.height = 1050;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, outCanvas.width, outCanvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      outCanvas.toBlob(resolve, 'image/jpeg', 0.92)
    );
    if (!blob) return;

    const file = new File([blob], `pokebinder-scan-${Date.now()}.jpg`, { type: 'image/jpeg' });
    await processCapturedFile(file);
  };

  const resetForNextScan = () => {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoFile(null);
    setPhotoPreviewUrl('');
    setMatches([]);
    setSelectedMatch(null);
    setSearchQuery('');
    setSearchNumber('');
    setManualName('');
    setManualSet('');
    setManualLocalId('');
    setPurchasePrice('');
    setQuantity(1);
    setShowAlternatives(false);
    setError('');
    setStage('capture');
  };

  const handleConfirmSave = async (keepScanning: boolean) => {
    const finalName = (selectedMatch?.name || manualName || searchQuery).trim();
    if (!finalName) {
      setError('Seleziona una carta riconosciuta o scrivi il nome prima di confermare.');
      setShowAlternatives(true);
      return;
    }

    setSaving(true);
    setError('');
    try {
      const fd = new FormData();
      if (photoFile) fd.append('photo', photoFile);
      fd.append('albumId', albumId);
      fd.append('name', finalName);
      fd.append('setName', selectedMatch?.setName || manualSet || 'Edizione personalizzata');
      fd.append('setId', selectedMatch?.setId || '');
      fd.append('tcgdexId', selectedMatch?.tcgdexId || '');
      fd.append('localId', selectedMatch?.localId || manualLocalId || searchNumber || '');
      if (selectedMatch?.setTotal) fd.append('setTotal', String(selectedMatch.setTotal));
      fd.append('rarity', selectedMatch?.rarity || '');
      fd.append('types', JSON.stringify(selectedMatch?.types || []));
      fd.append('officialImage', selectedMatch?.officialImage || '');
      if (selectedMatch?.pricing) fd.append('pricing', JSON.stringify(selectedMatch.pricing));
      fd.append('language', searchLang);
      fd.append('variant', variant);
      fd.append('condition', condition);
      fd.append('quantity', String(quantity));
      if (purchasePrice.trim() !== '') fd.append('purchasePrice', purchasePrice.trim());

      const created = await api.addCard(fd);
      onCardAdded(created);
      setAddedCount((n) => n + 1);
      setLastAddedToast(`"${created.name}" aggiunta all'album!`);

      if (keepScanning) {
        resetForNextScan();
      } else {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore nel salvataggio della carta.');
    } finally {
      setSaving(false);
    }
  };

  const matchedPrice = selectedMatch
    ? currency === 'USD'
      ? selectedMatch.pricing.usd
      : selectedMatch.pricing.eur
    : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center sm:p-4"
      style={{ background: 'var(--modal-backdrop)', backdropFilter: 'blur(8px)' }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="binder-sheet w-full h-full sm:h-auto sm:max-h-[92vh] sm:max-w-2xl sm:rounded-3xl overflow-hidden flex flex-col"
      >
        {/* Top Scanner Header */}
        <div
          className="px-4 sm:px-5 py-3 flex items-center justify-between gap-2 border-b shrink-0"
          style={{ borderColor: 'var(--divider)' }}
        >
          <div className="soft-pill p-1 rounded-full inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setInputMode('camera');
                if (stage !== 'capture') resetForNextScan();
              }}
              className={`px-3 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1.5 ${
                inputMode === 'camera' ? 'soft-btn-primary' : ''
              }`}
              style={inputMode === 'camera' ? undefined : { color: 'var(--text-muted)' }}
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Scanner Live</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode('gallery');
                setStage('capture');
              }}
              className={`px-3 py-1 rounded-full text-xs font-bold inline-flex items-center gap-1.5 ${
                inputMode === 'gallery' ? 'soft-btn-primary' : ''
              }`}
              style={inputMode === 'gallery' ? undefined : { color: 'var(--text-muted)' }}
            >
              <Images className="w-3.5 h-3.5" />
              <span>Galleria / Cerca</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Lingua carte"
              value={searchLang}
              onChange={(e) => setSearchLang(e.target.value as CardLanguage)}
              className="soft-pill px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer"
            >
              {(Object.keys(LANGUAGE_LABELS) as CardLanguage[]).map((l) => (
                <option key={l} value={l}>
                  {l.toUpperCase()}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi scanner"
              className="soft-pill soft-pill-interactive w-8 h-8 rounded-full flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Continuous Scan Feedback Banner */}
        {lastAddedToast && (
          <div className="px-4 py-2 text-xs font-bold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5" />
              {lastAddedToast} ({addedCount} in questa sessione)
            </span>
            <button type="button" onClick={onClose} className="underline">
              Vai all’album
            </button>
          </div>
        )}

        {/* ==================== PHASE 1A: LIVE CAMERA VIEWFINDER ==================== */}
        {stage === 'capture' && inputMode === 'camera' && (
          <div className="flex-1 flex flex-col bg-slate-950 relative overflow-hidden min-h-[460px] sm:min-h-[540px]">
            <div ref={frameContainerRef} className="relative flex-1 w-full overflow-hidden">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="absolute inset-0 w-full h-full object-cover"
              />

              {/* PullVue-style Darkened Mask + 5:7 Card Reticle */}
              {cameraReady && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 pointer-events-none">
                  <div
                    ref={guideBoxRef}
                    className="relative aspect-[5/7] h-[68%] max-h-[370px] rounded-2xl"
                    style={{
                      boxShadow: '0 0 0 9999px rgba(8, 12, 22, 0.56)',
                    }}
                  >
                    {/* Crisp Corner Brackets */}
                    <span className="absolute -top-0.5 -left-0.5 w-7 h-7 border-t-[3px] border-l-[3px] border-white rounded-tl-2xl" />
                    <span className="absolute -top-0.5 -right-0.5 w-7 h-7 border-t-[3px] border-r-[3px] border-white rounded-tr-2xl" />
                    <span className="absolute -bottom-0.5 -left-0.5 w-7 h-7 border-b-[3px] border-l-[3px] border-white rounded-bl-2xl" />
                    <span className="absolute -bottom-0.5 -right-0.5 w-7 h-7 border-b-[3px] border-r-[3px] border-white rounded-br-2xl" />
                    <span className="absolute inset-x-4 top-[14%] border-t border-dashed border-white/35" />
                  </div>
                  <p className="mt-4 px-3.5 py-1 rounded-full bg-black/55 text-white text-xs font-semibold backdrop-blur-sm">
                    Inquadra la carta nella cornice e premi Scansiona
                  </p>
                </div>
              )}

              {/* Camera Error / Permission Fallback */}
              {cameraError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white bg-slate-900/95 space-y-4">
                  <div className="w-14 h-14 rounded-full bg-white/10 flex items-center justify-center">
                    <Camera className="w-7 h-7 text-rose-400" />
                  </div>
                  <p className="text-sm max-w-xs leading-relaxed text-slate-200">{cameraError}</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={startCamera}
                      className="soft-btn-primary px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Riprova Fotocamera</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInputMode('gallery')}
                      className="px-4 py-2 rounded-full text-xs font-bold bg-white/15 hover:bg-white/25 text-white inline-flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Carica da Galleria</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Floating Top-Right Camera Utility Controls */}
              {cameraReady && (
                <div className="absolute top-3 right-3 flex items-center gap-2">
                  {torchSupported && (
                    <button
                      type="button"
                      onClick={toggleTorch}
                      aria-label="Torcia"
                      className={`w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-md transition ${
                        torchOn ? 'bg-amber-400 text-slate-900' : 'bg-black/50 text-white'
                      }`}
                    >
                      <Flashlight className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                    aria-label="Cambia fotocamera"
                    className="w-10 h-10 rounded-full bg-black/50 text-white flex items-center justify-center backdrop-blur-md"
                  >
                    <SwitchCamera className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {/* Bottom Shutter Bar */}
            <div className="px-5 py-4 bg-slate-950/95 border-t border-white/10 flex items-center justify-between gap-4">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Galleria</span>
              </button>

              <button
                type="button"
                disabled={!cameraReady}
                onClick={handleShutterCapture}
                className="soft-btn-crimson px-7 py-3 rounded-full text-sm font-extrabold inline-flex items-center gap-2 disabled:opacity-40"
              >
                <Camera className="w-4 h-4" />
                <span>Scansiona Carta</span>
              </button>

              <div className="w-[82px] text-right text-[11px] text-slate-400 font-mono">
                {hasGeminiKey ? 'AI Vision' : 'OCR+pHash'}
              </div>
            </div>
          </div>
        )}

        {/* ==================== PHASE 1B: GALLERY UPLOAD & MANUAL SEARCH ==================== */}
        {stage === 'capture' && inputMode === 'gallery' && (
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) processCapturedFile(f);
              }}
              onClick={() => fileInputRef.current?.click()}
              className="pocket-recess rounded-3xl p-8 text-center cursor-pointer space-y-3 border-2 border-dashed hover:border-blue-400 transition"
              style={{ borderColor: 'var(--divider)' }}
            >
              <div className="soft-pill w-14 h-14 mx-auto rounded-full flex items-center justify-center">
                <Upload className="w-6 h-6 text-blue-500" />
              </div>
              <div className="font-display font-extrabold text-base">
                Carica una foto dalla galleria o trascinala qui
              </div>
              <p className="text-xs max-w-sm mx-auto" style={{ color: 'var(--text-muted)' }}>
                Riconosceremo nome, edizione e artwork con OCR + RGB pHash e ti faremo confermare la carta prima di
                salvarla nell’album.
              </p>
            </div>

            {/* Direct Catalog Search without Photo */}
            <div className="space-y-2.5">
              <div className="text-xs font-bold" style={{ color: 'var(--text-muted)' }}>
                Oppure cerca direttamente nel catalogo Pokémon (TCGdex):
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      runSearchAndVisualRank(searchQuery, searchNumber, searchLang, '').then((res) => {
                        if (res.length > 0) setStage('confirm');
                      });
                    }
                  }}
                  placeholder="Es. Charizard V, Pikachu 173/165..."
                  className="soft-input flex-1 px-4 py-2.5 rounded-full text-sm"
                />
                <button
                  type="button"
                  disabled={searching}
                  onClick={() =>
                    runSearchAndVisualRank(searchQuery, searchNumber, searchLang, '').then((res) => {
                      if (res.length > 0) setStage('confirm');
                    })
                  }
                  className="soft-btn-primary px-5 py-2.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5"
                >
                  {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>Cerca</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ==================== PHASE 2: ANALYZING OVERLAY ==================== */}
        {stage === 'analyzing' && (
          <div className="flex-1 flex flex-col items-center justify-center p-8 space-y-5 min-h-[420px]">
            {photoPreviewUrl && (
              <div className="pocket-recess p-2 rounded-2xl w-44">
                <div className="aspect-[5/7] rounded-xl overflow-hidden relative">
                  <img src={photoPreviewUrl} alt="Scansione" className="w-full h-full object-cover" />
                  <div className="absolute inset-0 bg-blue-500/20 animate-pulse" />
                </div>
              </div>
            )}
            <div className="flex items-center gap-2.5 text-sm font-bold">
              <Loader2 className="w-5 h-5 animate-spin" style={{ color: 'var(--accent-blue-from)' }} />
              <span>{statusMessage || 'Analisi carta in corso...'}</span>
            </div>
            <p className="text-xs text-center max-w-xs" style={{ color: 'var(--text-muted)' }}>
              Confronto nome, numero e artwork con il catalogo Cardmarket / TCGdex
            </p>
          </div>
        )}

        {/* ==================== PHASE 3: PULLVUE-STYLE VISUAL CONFIRMATION ==================== */}
        {stage === 'confirm' && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
            {/* Side-by-Side Comparison: Your Captured Card vs Recognized Card */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  {selectedMatch ? 'È questa la carta che stavi inquadrando?' : 'Conferma o cerca la carta'}
                </span>
                {engineBadge && (
                  <span
                    className="font-mono text-[10px] px-2 py-0.5 rounded-full"
                    style={{ background: 'var(--pocket-bg)', color: 'var(--text-muted)' }}
                  >
                    {engineBadge}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 sm:gap-5 items-stretch">
                {/* Left: Your Framed Real Photo */}
                <div className="pocket-recess rounded-2xl p-2.5 flex flex-col items-center">
                  <div className="aspect-[5/7] w-full max-w-[185px] rounded-xl overflow-hidden bg-black/10 relative">
                    {photoPreviewUrl ? (
                      <img src={photoPreviewUrl} alt="La tua carta" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center text-xs opacity-60">
                        <Camera className="w-5 h-5 mb-1" />
                        <span>Nessuna foto caricata</span>
                      </div>
                    )}
                    <span className="absolute bottom-1.5 inset-x-1.5 text-center py-0.5 rounded-full text-[10px] font-bold bg-black/60 text-white backdrop-blur-sm">
                      La Tua Foto
                    </span>
                  </div>
                </div>

                {/* Right: Matched Official Card + Live Price */}
                <div className="pocket-recess rounded-2xl p-2.5 flex flex-col items-center justify-between">
                  {selectedMatch ? (
                    <>
                      <div className="aspect-[5/7] w-full max-w-[185px] rounded-xl overflow-hidden bg-black/10 relative">
                        {selectedMatch.officialImage && (
                          <img
                            src={selectedMatch.officialImage}
                            alt={selectedMatch.name}
                            className="w-full h-full object-cover"
                          />
                        )}
                        {selectedMatch.visualScore !== undefined && (
                          <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white shadow">
                            {selectedMatch.visualScore}% match
                          </span>
                        )}
                        <span className="absolute bottom-1.5 inset-x-1.5 text-center py-0.5 rounded-full text-[10px] font-bold bg-blue-600/85 text-white backdrop-blur-sm">
                          Riconosciuta
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="aspect-[5/7] w-full max-w-[185px] rounded-xl border border-dashed flex flex-col items-center justify-center p-3 text-center text-xs gap-2" style={{ borderColor: 'var(--divider)', color: 'var(--text-muted)' }}>
                      <Search className="w-5 h-5" />
                      <span>Nessun match automatico. Usa la ricerca qui sotto.</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Matched Card Info & Live Price Banner */}
            {selectedMatch && (
              <div className="soft-pill rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-display text-base font-extrabold truncate">{selectedMatch.name}</div>
                  <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                    {selectedMatch.setName} · #{selectedMatch.localId}
                    {selectedMatch.setTotal ? `/${selectedMatch.setTotal}` : ''}
                    {selectedMatch.rarity ? ` · ${selectedMatch.rarity}` : ''}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[10px] font-semibold" style={{ color: 'var(--text-subtle)' }}>
                    Cardmarket
                  </div>
                  <div
                    className="font-display text-lg font-extrabold tabular-nums"
                    style={{ color: 'var(--accent-blue-from)' }}
                  >
                    {formatMoney(matchedPrice, currency)}
                  </div>
                </div>
              </div>
            )}

            {/* Quick Variant / Condition / Album Chips */}
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-bold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Variante
                </label>
                <select
                  value={variant}
                  onChange={(e) => setVariant(e.target.value as CardVariant)}
                  className="soft-input w-full px-2.5 py-2 rounded-xl text-xs font-semibold"
                >
                  {(Object.keys(VARIANT_LABELS) as CardVariant[]).map((v) => (
                    <option key={v} value={v}>
                      {VARIANT_LABELS[v]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Condizione
                </label>
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as CardCondition)}
                  className="soft-input w-full px-2.5 py-2 rounded-xl text-xs font-semibold"
                >
                  {(Object.keys(CONDITION_LABELS) as CardCondition[]).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Album
                </label>
                <select
                  value={albumId}
                  onChange={(e) => setAlbumId(e.target.value)}
                  className="soft-input w-full px-2.5 py-2 rounded-xl text-xs font-semibold"
                >
                  {albums.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Toggle Alternatives & Quick Refine Search */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowAlternatives((v) => !v)}
                  className="text-xs font-bold underline"
                  style={{ color: 'var(--accent-blue-from)' }}
                >
                  {showAlternatives
                    ? 'Nascondi altri match e ricerca'
                    : `Non è questa? Vedi altri match (${matches.length}) o cerca`}
                </button>

                <button
                  type="button"
                  onClick={resetForNextScan}
                  className="text-xs font-semibold inline-flex items-center gap-1"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Riscansiona</span>
                </button>
              </div>

              {showAlternatives && (
                <div className="pocket-recess rounded-2xl p-3 space-y-3">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        if (!selectedMatch) setManualName(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          runSearchAndVisualRank(searchQuery, searchNumber, searchLang, photoPreviewUrl);
                        }
                      }}
                      placeholder="Nome (es. Charizard, Pikachu)"
                      className="soft-input flex-1 px-3 py-1.5 rounded-full text-xs"
                    />
                    <input
                      type="text"
                      value={searchNumber}
                      onChange={(e) => setSearchNumber(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          runSearchAndVisualRank(searchQuery, searchNumber, searchLang, photoPreviewUrl);
                        }
                      }}
                      placeholder="N° (154)"
                      className="soft-input w-20 px-2.5 py-1.5 rounded-full text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={searching}
                      onClick={() =>
                        runSearchAndVisualRank(searchQuery, searchNumber, searchLang, photoPreviewUrl)
                      }
                      className="soft-btn-primary px-3.5 py-1.5 rounded-full text-xs font-bold"
                    >
                      {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Cerca'}
                    </button>
                  </div>

                  {matches.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto">
                      {matches.map((m) => {
                        const isSel = selectedMatch?.tcgdexId === m.tcgdexId;
                        const p = currency === 'USD' ? m.pricing.usd : m.pricing.eur;
                        return (
                          <button
                            key={m.tcgdexId}
                            type="button"
                            onClick={() => applyCandidate(m)}
                            className={`soft-pill p-1.5 rounded-xl text-left flex items-center gap-2 ${
                              isSel ? 'ring-2 ring-blue-500' : 'opacity-85 hover:opacity-100'
                            }`}
                          >
                            <img
                              src={m.officialThumb || m.officialImage}
                              alt={m.name}
                              className="w-9 h-12 rounded object-cover shrink-0 bg-black/10"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-[11px] font-bold truncate">{m.name}</div>
                              <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                                {m.setName} #{m.localId}
                              </div>
                              <div className="flex items-center justify-between text-[10px] mt-0.5">
                                <span className="font-bold" style={{ color: 'var(--accent-blue-from)' }}>
                                  {formatMoney(p, currency)}
                                </span>
                                {m.visualScore !== undefined && (
                                  <span className="font-mono text-emerald-600 dark:text-emerald-400">
                                    {m.visualScore}%
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {matches.length === 0 && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        placeholder="Nome carta manuale"
                        className="soft-input px-3 py-1.5 rounded-xl text-xs"
                      />
                      <input
                        type="text"
                        value={manualSet}
                        onChange={(e) => setManualSet(e.target.value)}
                        placeholder="Edizione manuale"
                        className="soft-input px-3 py-1.5 rounded-xl text-xs"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {error && (
              <div className="rounded-2xl px-3.5 py-2 text-xs font-semibold bg-rose-500/10 text-rose-500">
                {error}
              </div>
            )}

            {/* PullVue-style Confirm CTA Bar */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleConfirmSave(false)}
                className="soft-btn-primary flex-1 py-3 px-5 rounded-full text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4 stroke-[2.5]" />}
                <span>Sì, è questa · Aggiungi all’Album</span>
              </button>

              {inputMode === 'camera' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleConfirmSave(true)}
                  className="soft-pill soft-pill-interactive py-3 px-4 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  <Camera className="w-3.5 h-3.5 text-rose-500" />
                  <span>Conferma e Scansiona Altra</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Hidden shared file input for Gallery picking */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) processCapturedFile(f);
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}
