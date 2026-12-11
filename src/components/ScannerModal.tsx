import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  Camera,
  Check,
  Flashlight,
  HelpCircle,
  Images,
  Loader2,
  PlusCircle,
  RefreshCw,
  Search,
  Share2,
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
  CardPricing,
  CardVariant,
  Currency,
  TcgSearchResult,
} from '../types';
import { computeClientPrices } from '../utils/clientTcg';
import {
  buildCardmarketUrl,
  CONDITION_LABELS,
  formatMoney,
  getLanguageMultiplier,
  getPriceMultiplier,
  getVariantLabel,
  LANGUAGE_LABELS,
} from '../utils/format';
import {
  detectVariantVisually,
  getAvailableVariants,
  getContextualVariantTip,
} from '../utils/variantDetector';
import {
  matchCardRegion,
  preloadVisualDatabase,
  resetMotionTracker,
  type VisualMatchCandidate,
} from '../utils/liveVisualIndex';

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
type SheetMode = 'none' | 'single' | 'options';

const GRADE_OPTIONS = [
  '',
  'PSA 10',
  'PSA 9',
  'PSA 8',
  'BGS 10',
  'BGS 9.5',
  'BGS 9',
  'CGC 10',
  'GRAAD 10',
  'GRAAD 9.5',
  'GRAAD 9',
];

export function ScannerModal({
  albums,
  defaultAlbumId,
  defaultLanguage,
  currency,
  onClose,
  onCardAdded,
}: ScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameContainerRef = useRef<HTMLDivElement>(null);
  const guideBoxRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const scanningBusyRef = useRef(false);
  const cooldownUntilRef = useRef(0);
  const streakRef = useRef<{ id: string; count: number; uncertainFrames: number }>({
    id: '',
    count: 0,
    uncertainFrames: 0,
  });

  const [inputMode, setInputMode] = useState<InputMode>('camera');
  const [sheetMode, setSheetMode] = useState<SheetMode>('none');

  // Visual database loading state
  const [dbReady, setDbReady] = useState(false);
  const [dbError, setDbError] = useState('');

  // Camera state
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [liveHint, setLiveHint] = useState('Inquadra una carta Pokémon...');
  const [cardDetectedInFrame, setCardDetectedInFrame] = useState(false);

  // Captured frame & recognized candidates
  const [capturedFile, setCapturedFile] = useState<File | null>(null);
  const [capturedPreviewUrl, setCapturedPreviewUrl] = useState('');
  const [showCapturedPhoto, setShowCapturedPhoto] = useState(false);

  const [candidates, setCandidates] = useState<VisualMatchCandidate[]>([]);
  const [selectedCard, setSelectedCard] = useState<VisualMatchCandidate | null>(null);
  const [liveDetail, setLiveDetail] = useState<TcgSearchResult | null>(null);
  const [loadingPrice, setLoadingPrice] = useState(false);

  // Manual search inside "Non è questa carta?" options sheet
  const [searchQuery, setSearchQuery] = useState('');
  const [searchingCatalog, setSearchingCatalog] = useState(false);

  // Quick customization before adding
  const [albumId, setAlbumId] = useState(defaultAlbumId);
  const [language, setLanguage] = useState<CardLanguage>(defaultLanguage);
  const [variant, setVariant] = useState<CardVariant>('holo');
  const [condition, setCondition] = useState<CardCondition>('NM');
  const [grade, setGrade] = useState('');
  const [showGradingPicker, setShowGradingPicker] = useState(false);
  const [variantAutoReason, setVariantAutoReason] = useState('');
  const [showVariantTip, setShowVariantTip] = useState(true);

  const [saving, setSaving] = useState(false);
  const [addedToast, setAddedToast] = useState('');
  const [addedCount, setAddedCount] = useState(0);

  // 1. Preload the 22,131-card visual index immediately
  useEffect(() => {
    let cancelled = false;
    preloadVisualDatabase()
      .then(() => {
        if (!cancelled) setDbReady(true);
      })
      .catch((err) => {
        if (!cancelled) setDbError(err instanceof Error ? err.message : 'Errore caricamento database visivo');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Fetch live Cardmarket EUR / TCGplayer USD details & run visual variant detection
  useEffect(() => {
    if (!selectedCard) {
      setLiveDetail(null);
      setVariantAutoReason('');
      return;
    }
    let cancelled = false;
    setLoadingPrice(true);
    setVariantAutoReason('');

    api
      .getTcgCard(selectedCard.tcgdexId, language)
      .then(async (detail) => {
        if (cancelled) return;
        setLiveDetail(detail);
        const avail = getAvailableVariants(detail?.variants);
        const initialDefault: CardVariant = avail.includes('holo') ? 'holo' : avail[0] || 'normal';
        setVariant(initialDefault);

        if (capturedPreviewUrl && (detail?.officialImage || selectedCard.officialImage)) {
          const hint = await detectVariantVisually(
            capturedPreviewUrl,
            detail?.officialImage || selectedCard.officialImage,
            detail?.setId,
            selectedCard.tcgdexId,
            avail
          );
          if (!cancelled && hint.autoDetected) {
            setVariant(hint.suggestedVariant);
            if (hint.reason) setVariantAutoReason(hint.reason);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPrice(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCard, language, capturedPreviewUrl]);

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

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Fotocamera non disponibile su questo browser. Usa "Galleria" in alto.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      const track = stream.getVideoTracks()[0];
      const caps = track?.getCapabilities?.() as MediaTrackCapabilities & {
        torch?: boolean;
        focusMode?: string[];
      };
      setTorchSupported(Boolean(caps?.torch));

      // Request continuous autofocus on Android/mobile cameras so focus never locks stale after multiple scans
      if (caps?.focusMode?.includes('continuous')) {
        track
          .applyConstraints({
            advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
          })
          .catch(() => undefined);
      }

      setCameraReady(true);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError('Permesso fotocamera negato. Concedi l’accesso al browser o carica dalla Galleria.');
      } else {
        setCameraError('Fotocamera non trovata. Puoi caricare una foto dalla Galleria.');
      }
    }
  }, [facingMode, stopCamera]);

  useEffect(() => {
    if (inputMode === 'camera') {
      startCamera();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [inputMode, startCamera, stopCamera]);

  useEffect(() => {
    return () => {
      if (capturedPreviewUrl) URL.revokeObjectURL(capturedPreviewUrl);
    };
  }, [capturedPreviewUrl]);

  /** Compute guide rectangle mapped to video pixel coordinates */
  const getVideoGuideCrop = useCallback((paddingRatio = 0) => {
    const video = videoRef.current;
    const container = frameContainerRef.current;
    const guide = guideBoxRef.current;
    if (!video || !container || !guide || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    const vW = video.videoWidth;
    const vH = video.videoHeight;
    const cRect = container.getBoundingClientRect();
    const gRect = guide.getBoundingClientRect();

    const scale = Math.max(cRect.width / vW, cRect.height / vH);
    const renderedW = vW * scale;
    const renderedH = vH * scale;
    const offsetX = (renderedW - cRect.width) / 2;
    const offsetY = (renderedH - cRect.height) / 2;

    let x = (gRect.left - cRect.left + offsetX) / scale;
    let y = (gRect.top - cRect.top + offsetY) / scale;
    let w = gRect.width / scale;
    let h = gRect.height / scale;

    if (paddingRatio > 0) {
      const padX = w * paddingRatio;
      const padY = h * paddingRatio;
      x -= padX;
      y -= padY;
      w += padX * 2;
      h += padY * 2;
    }

    x = Math.max(0, x);
    y = Math.max(0, y);
    w = Math.min(vW - x, w);
    h = Math.min(vH - y, h);
    return { video, x, y, w, h };
  }, []);

  /** Silently freezes the current 5:7 video crop as a File so user also keeps their real photo */
  const captureCurrentVideoFrame = useCallback(async () => {
    const crop = getVideoGuideCrop(0);
    if (!crop) return;
    const canvas = document.createElement('canvas');
    canvas.width = 700;
    canvas.height = 980;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(crop.video, crop.x, crop.y, crop.w, crop.h, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.9));
    if (!blob) return;
    const file = new File([blob], `scan-${Date.now()}.jpg`, { type: 'image/jpeg' });
    setCapturedFile(file);
    setCapturedPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
  }, [getVideoGuideCrop]);

  // 3. CONTINUOUS ZERO-CLICK LIVE AUTO-SCANNER LOOP (~4 scans/sec when sheet is closed!)
  useEffect(() => {
    if (inputMode !== 'camera' || !cameraReady || !dbReady || sheetMode !== 'none') {
      return;
    }

    const timer = window.setInterval(async () => {
      if (scanningBusyRef.current) return;
      if (Date.now() < cooldownUntilRef.current) return;

      const video = videoRef.current;
      if (video && video.paused) {
        video.play().catch(() => undefined);
      }

      const crop = getVideoGuideCrop(0.1);
      if (!crop) return;

      scanningBusyRef.current = true;
      try {
        const res = await matchCardRegion(crop.video, crop.x, crop.y, crop.w, crop.h, true);

        if (res.isMoving) {
          setCardDetectedInFrame(true);
          setLiveHint('Tieni ferma la carta un attimo...');
          streakRef.current = { id: '', count: 0, uncertainFrames: 0 };
          return;
        }

        if (!res.hasCard || !res.topMatch) {
          setCardDetectedInFrame(false);
          setLiveHint('Inquadra una carta Pokémon nella cornice...');
          streakRef.current = { id: '', count: 0, uncertainFrames: 0 };
          return;
        }

        setCardDetectedInFrame(true);

        // High-confidence path: lock onto exact card after 2 stable sharp frames (~0.6s)!
        if (res.confident) {
          if (streakRef.current.id === res.topMatch.tcgdexId) {
            streakRef.current.count += 1;
          } else {
            streakRef.current = { id: res.topMatch.tcgdexId, count: 1, uncertainFrames: 0 };
          }

          setLiveHint(`Riconoscimento: ${res.topMatch.name}...`);

          if (streakRef.current.count >= 2) {
            await captureCurrentVideoFrame();
            setCandidates(res.candidates);
            setSelectedCard(res.topMatch);
            setShowCapturedPhoto(false);
            setSheetMode('single');
            streakRef.current = { id: '', count: 0, uncertainFrames: 0 };
          }
          return;
        }

        // Uncertain path: card is steady in frame, multiple visually close candidates
        if (res.topMatch.score >= 69.0) {
          streakRef.current.uncertainFrames += 1;
          setLiveHint('Carta rilevata — messa a fuoco opzioni...');

          if (streakRef.current.uncertainFrames >= 4) {
            await captureCurrentVideoFrame();
            setCandidates(res.candidates);
            setSelectedCard(res.topMatch);
            setSheetMode('options');
            streakRef.current = { id: '', count: 0, uncertainFrames: 0 };
          }
        } else {
          setLiveHint('Avvicina leggermente la carta alla cornice...');
          streakRef.current.uncertainFrames = Math.max(0, streakRef.current.uncertainFrames - 1);
        }
      } catch {
        // Ignore transient frame read errors
      } finally {
        scanningBusyRef.current = false;
      }
    }, 360);

    return () => window.clearInterval(timer);
  }, [inputMode, cameraReady, dbReady, sheetMode, getVideoGuideCrop, captureCurrentVideoFrame]);

  /** Manual instant trigger ("Mostra opzioni ora") in case user doesn't want to wait 1s */
  const handleManualShowOptions = async () => {
    const crop = getVideoGuideCrop(0.1);
    if (!crop || !dbReady) return;
    await captureCurrentVideoFrame();
    const res = await matchCardRegion(crop.video, crop.x, crop.y, crop.w, crop.h, false);
    setCandidates(res.candidates);
    setSelectedCard(res.topMatch);
    setSheetMode(res.confident && res.topMatch ? 'single' : 'options');
  };

  /** Gallery uploaded photo -> instant 22,131-card visual match */
  const handleGalleryFile = async (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const url = URL.createObjectURL(file);
    setCapturedFile(file);
    setCapturedPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });

    const res = await matchCardRegion(img, 0, 0, img.naturalWidth, img.naturalHeight, false);
    setCandidates(res.candidates);
    setSelectedCard(res.topMatch);
    setShowCapturedPhoto(false);
    setSheetMode(res.confident && res.topMatch ? 'single' : 'options');
  };

  const handleManualCatalogSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearchingCatalog(true);
    try {
      const res = await api.searchTcg({ q: searchQuery.trim(), lang: language });
      const mapped: VisualMatchCandidate[] = res.results.map((r) => ({
        tcgdexId: r.tcgdexId,
        name: r.name,
        setName: r.setName,
        localId: r.localId,
        officialImage: r.officialImage,
        officialThumb: r.officialThumb || r.officialImage,
        fallbackImage: r.officialImage,
        fallbackThumb: r.officialThumb || r.officialImage,
        score: 100,
      }));
      if (mapped.length > 0) {
        setCandidates(mapped);
      }
    } finally {
      setSearchingCatalog(false);
    }
  };

  const resumeNextScan = () => {
    setSheetMode('none');
    setShowGradingPicker(false);
    setGrade('');
    setSearchQuery('');
    setSelectedCard(null);
    setLiveDetail(null);
    setCapturedFile(null);
    setCapturedPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    resetMotionTracker();
    streakRef.current = { id: '', count: 0, uncertainFrames: 0 };
    // 900ms cooldown so user has time to swap cards without re-scanning the previous card
    cooldownUntilRef.current = Date.now() + 900;
    setLiveHint('Pronto per la prossima carta...');
  };

  /** Tap on viewfinder to trigger a fresh autofocus cycle and reset scanner state */
  const handleRefocusTap = async () => {
    resetMotionTracker();
    streakRef.current = { id: '', count: 0, uncertainFrames: 0 };
    setLiveHint('Messa a fuoco fotocamera...');
    const track = streamRef.current?.getVideoTracks()[0];
    const caps = track?.getCapabilities?.() as MediaTrackCapabilities & { focusMode?: string[] };
    if (track && caps?.focusMode) {
      try {
        if (caps.focusMode.includes('single-shot')) {
          await track.applyConstraints({
            advanced: [{ focusMode: 'single-shot' } as MediaTrackConstraintSet],
          });
        }
        if (caps.focusMode.includes('continuous')) {
          await track.applyConstraints({
            advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
          });
        }
      } catch {
        // Ignore if hardware rejects focus reset
      }
    }
  };

  const handleAddToCollection = async () => {
    if (!selectedCard) return;
    setSaving(true);
    try {
      const pricing: CardPricing = liveDetail?.pricing
        ? computeClientPrices(liveDetail.pricing, variant)
        : {
            eur: null,
            usd: null,
            cardmarket: null,
            tcgplayer: null,
          };

      const fd = new FormData();
      if (capturedFile) fd.append('photo', capturedFile);
      fd.append('albumId', albumId);
      fd.append('tcgdexId', selectedCard.tcgdexId);
      fd.append('name', liveDetail?.name || selectedCard.name);
      fd.append('setName', liveDetail?.setName || selectedCard.setName);
      fd.append('setId', liveDetail?.setId || '');
      fd.append('localId', liveDetail?.localId || selectedCard.localId);
      if (liveDetail?.setTotal) fd.append('setTotal', String(liveDetail.setTotal));
      fd.append('rarity', liveDetail?.rarity || '');
      fd.append('types', JSON.stringify(liveDetail?.types || []));
      fd.append('officialImage', liveDetail?.officialImage || selectedCard.officialImage);
      fd.append('pricing', JSON.stringify(pricing));
      fd.append('language', language);
      fd.append('variant', variant);
      fd.append('condition', condition);
      if (grade) fd.append('grade', grade);
      fd.append('quantity', '1');

      const created = await api.addCard(fd);
      onCardAdded(created);
      setAddedCount((c) => c + 1);
      setAddedToast(`${created.name} aggiunta alla collezione!`);

      if (inputMode === 'camera') {
        resumeNextScan();
      } else {
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      // Ignore unsupported hardware
    }
  };

  const availableVariants = getAvailableVariants(liveDetail?.variants);
  const variantPricing = liveDetail?.pricing
    ? computeClientPrices(liveDetail.pricing, variant)
    : null;
  const basePrice = variantPricing
    ? currency === 'USD'
      ? variantPricing.usd
      : variantPricing.eur
    : null;
  const priceAdj = getPriceMultiplier(condition, grade);
  const langAdj = getLanguageMultiplier(language);
  const activePrice =
    basePrice !== null ? Number((basePrice * priceAdj.factor * langAdj.factor).toFixed(2)) : null;
  const variantTipText = getContextualVariantTip(
    liveDetail?.setId,
    liveDetail?.setName || selectedCard?.setName,
    selectedCard?.tcgdexId,
    availableVariants
  );

  return (
    <div className="fixed inset-0 h-[100dvh] z-50 bg-slate-950 text-white flex flex-col">
      {/* Top Minimal Scanner Bar */}
      <div
        className="px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 bg-slate-950 z-20 border-b border-white/10"
        style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}
      >
        <div className="bg-white/10 p-1 rounded-full inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setInputMode('camera');
              resumeNextScan();
            }}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition ${
              inputMode === 'camera' ? 'bg-white text-slate-950' : 'text-white/75'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Auto-Scan</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode('gallery');
              setSheetMode('none');
            }}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition ${
              inputMode === 'gallery' ? 'bg-white text-slate-950' : 'text-white/75'
            }`}
          >
            <Images className="w-3.5 h-3.5" />
            <span>Galleria / Cerca</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {addedCount > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-bold">
              +{addedCount} aggiunte
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi scanner"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Toast after adding card */}
      {addedToast && sheetMode === 'none' && (
        <div className="mx-auto mt-2 px-4 py-1.5 rounded-full bg-emerald-500 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 z-20 shadow-lg">
          <Check className="w-3.5 h-3.5 stroke-[3]" />
          <span>{addedToast}</span>
        </div>
      )}

      {/* ==================== LIVE CAMERA VIEWPORT (NO SHUTTER CLICK NEEDED!) ==================== */}
      {inputMode === 'camera' && (
        <div
          ref={frameContainerRef}
          onClick={() => {
            if (cameraReady && sheetMode === 'none') handleRefocusTap();
          }}
          className="relative flex-1 w-full overflow-hidden"
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="absolute inset-0 w-full h-full object-cover"
          />

          {/* Card Alignment Reticle */}
          {cameraReady && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 pointer-events-none">
              <div
                ref={guideBoxRef}
                className={`relative aspect-[5/7] h-[66%] max-h-[410px] rounded-2xl transition-all duration-200 ${
                  cardDetectedInFrame ? 'scale-[1.01]' : ''
                }`}
                style={{
                  boxShadow: '0 0 0 9999px rgba(8, 10, 18, 0.58)',
                }}
              >
                <span
                  className={`absolute -top-0.5 -left-0.5 w-8 h-8 border-t-[3.5px] border-l-[3.5px] rounded-tl-2xl transition-colors ${
                    cardDetectedInFrame ? 'border-emerald-400' : 'border-white'
                  }`}
                />
                <span
                  className={`absolute -top-0.5 -right-0.5 w-8 h-8 border-t-[3.5px] border-r-[3.5px] rounded-tr-2xl transition-colors ${
                    cardDetectedInFrame ? 'border-emerald-400' : 'border-white'
                  }`}
                />
                <span
                  className={`absolute -bottom-0.5 -left-0.5 w-8 h-8 border-b-[3.5px] border-l-[3.5px] rounded-bl-2xl transition-colors ${
                    cardDetectedInFrame ? 'border-emerald-400' : 'border-white'
                  }`}
                />
                <span
                  className={`absolute -bottom-0.5 -right-0.5 w-8 h-8 border-b-[3.5px] border-r-[3.5px] rounded-br-2xl transition-colors ${
                    cardDetectedInFrame ? 'border-emerald-400' : 'border-white'
                  }`}
                />
              </div>

              <div className="mt-4 px-4 py-1.5 rounded-full bg-black/65 backdrop-blur-md text-xs font-semibold flex items-center gap-2">
                {!dbReady ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                    <span>Caricamento indice 22.000+ carte Pokémon...</span>
                  </>
                ) : (
                  <>
                    <span
                      className={`w-2 h-2 rounded-full ${
                        cardDetectedInFrame ? 'bg-emerald-400 animate-ping' : 'bg-white/60'
                      }`}
                    />
                    <span>{liveHint}</span>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Camera Error */}
          {(cameraError || dbError) && (
            <div className="absolute inset-0 bg-slate-950/95 flex flex-col items-center justify-center p-6 text-center space-y-4">
              <p className="text-sm max-w-xs text-slate-300">{cameraError || dbError}</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={startCamera}
                  className="px-4 py-2 rounded-full bg-blue-600 text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Riprova</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('gallery')}
                  className="px-4 py-2 rounded-full bg-white/15 text-xs font-bold"
                >
                  Usa Galleria / Cerca
                </button>
              </div>
            </div>
          )}

          {/* Camera Utilities + Manual "Mostra Opzioni" */}
          {cameraReady && sheetMode === 'none' && (
            <>
              <div className="absolute top-3 right-3 flex items-center gap-2">
                {torchSupported && (
                  <button
                    type="button"
                    onClick={toggleTorch}
                    aria-label="Torcia"
                    className={`w-10 h-10 rounded-full flex items-center justify-center backdrop-blur-md ${
                      torchOn ? 'bg-amber-400 text-slate-950' : 'bg-black/50 text-white'
                    }`}
                  >
                    <Flashlight className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                  aria-label="Inverti fotocamera"
                  className="w-10 h-10 rounded-full bg-black/50 text-white flex items-center justify-center backdrop-blur-md"
                >
                  <SwitchCamera className="w-4 h-4" />
                </button>
              </div>

              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-x-0 flex justify-center gap-2 px-4"
                style={{ bottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
              >
                <button
                  type="button"
                  disabled={!dbReady}
                  onClick={handleManualShowOptions}
                  className="px-4 py-2.5 rounded-full bg-black/70 border border-white/20 text-xs font-bold disabled:opacity-40"
                >
                  Mostra opzioni
                </button>
                <button
                  type="button"
                  onClick={startCamera}
                  className="px-4 py-2.5 rounded-full bg-black/70 border border-white/20 text-xs font-bold inline-flex items-center gap-1.5"
                  title="Riavvia messa a fuoco fotocamera"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Fuoco</span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== GALLERY / DIRECT CATALOG SEARCH MODE ==================== */}
      {inputMode === 'gallery' && sheetMode === 'none' && (
        <div className="flex-1 overflow-y-auto p-5 max-w-xl w-full mx-auto space-y-5">
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) handleGalleryFile(f);
            }}
            className="rounded-3xl border-2 border-dashed border-white/20 hover:border-sky-400 bg-white/5 p-10 text-center cursor-pointer space-y-3 transition"
          >
            <Upload className="w-8 h-8 mx-auto text-sky-400" />
            <div className="font-display font-extrabold text-base">
              Scegli o trascina la foto di una carta
            </div>
            <p className="text-xs text-slate-400">
              Confronto visivo istantaneo su oltre 22.000 carte Pokémon senza bisogno di OCR
            </p>
          </div>

          <form onSubmit={handleManualCatalogSearch} className="space-y-2">
            <label className="block text-xs font-bold text-slate-400">
              Oppure cerca una carta per nome o numero:
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Es. Chandelure, Deoxys ex, Charizard 154..."
                className="flex-1 px-4 py-2.5 rounded-full bg-white/10 border border-white/15 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                disabled={searchingCatalog}
                className="px-5 py-2.5 rounded-full bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5"
              >
                {searchingCatalog ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                <span>Cerca</span>
              </button>
            </div>
          </form>

          {candidates.length > 0 && (
            <div className="grid grid-cols-3 gap-3 pt-2">
              {candidates.map((c) => (
                <button
                  key={c.tcgdexId}
                  type="button"
                  onClick={() => {
                    setSelectedCard(c);
                    setSheetMode('single');
                  }}
                  className="text-left group focus:outline-none"
                >
                  <div className="aspect-[5/7] rounded-xl overflow-hidden bg-white/5 border border-white/10 group-hover:border-sky-400 transition">
                    <img
                      src={c.officialThumb}
                      onError={(e) => {
                        if (e.currentTarget.src !== c.fallbackThumb) {
                          e.currentTarget.src = c.fallbackThumb;
                        }
                      }}
                      alt={c.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="mt-1 text-xs font-bold truncate">{c.name}</div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {c.setName} · #{c.localId}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== BOTTOM SHEET A: CONFIDENT SINGLE CARD (POKÉBINDER THEME) ==================== */}
      {sheetMode === 'single' && selectedCard && (
        <div
          className="fixed inset-0 z-30 flex items-end sm:items-center justify-center"
          style={{ background: 'var(--modal-backdrop)' }}
          onClick={resumeNextScan}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="binder-sheet w-full max-w-md rounded-t-3xl sm:rounded-3xl px-4 sm:px-5 pt-3 space-y-3 max-h-[92dvh] overflow-y-auto overscroll-contain shadow-2xl"
            style={{
              color: 'var(--text-main)',
              paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))',
            }}
          >
            {/* Drag Handle */}
            <div className="w-10 h-1 rounded-full mx-auto opacity-30" style={{ background: 'var(--text-muted)' }} />

            {/* Top Action Row */}
            <div className="flex items-center justify-between gap-4 text-xs sm:text-sm font-bold pt-1">
              <button
                type="button"
                onClick={() => setSheetMode('options')}
                className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-left"
                style={{ color: 'var(--accent-blue-from)' }}
              >
                Non è questa carta?
              </button>
              <button
                type="button"
                onClick={resumeNextScan}
                className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-right"
                style={{ color: 'var(--text-muted)' }}
              >
                Scansiona la prossima
              </button>
            </div>

            {/* Center Hero Card Preview */}
            <div className="flex flex-col items-center space-y-2 pt-1">
              <div
                onClick={() => {
                  if (capturedPreviewUrl) setShowCapturedPhoto((v) => !v);
                }}
                className="pocket-recess p-2 rounded-2xl cursor-pointer"
              >
                <div className="card-sleeve w-36 sm:w-52 aspect-[5/7] relative bg-black/10">
                  <img
                    src={
                      showCapturedPhoto && capturedPreviewUrl
                        ? capturedPreviewUrl
                        : liveDetail?.officialImage || selectedCard.officialImage
                    }
                    onError={(e) => {
                      if (!showCapturedPhoto && e.currentTarget.src !== selectedCard.fallbackImage) {
                        e.currentTarget.src = selectedCard.fallbackImage;
                      }
                    }}
                    alt={selectedCard.name}
                    className="w-full h-full object-cover"
                  />
                  {capturedPreviewUrl && (
                    <span className="absolute bottom-2 right-2 z-10 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-black/65 text-white backdrop-blur-sm">
                      {showCapturedPhoto ? 'Tua foto · Tocca per HD' : 'Tocca per tua foto'}
                    </span>
                  )}
                </div>
              </div>

              {/* Card Title + Edition + Dynamic Condition/Grade Price */}
              <div className="text-center space-y-0.5 pt-1">
                <h3 className="font-display text-2xl font-extrabold tracking-tight">
                  {liveDetail?.name || selectedCard.name}
                </h3>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {liveDetail?.setName || selectedCard.setName} · #{liveDetail?.localId || selectedCard.localId}
                  {liveDetail?.setTotal ? `/${liveDetail.setTotal}` : ''}
                </p>
                <div className="pt-1.5 inline-flex flex-wrap items-center justify-center gap-2 px-4 py-1.5 rounded-full pocket-recess">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    {priceAdj.label} · {langAdj.label}:
                  </span>
                  {loadingPrice ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--accent-blue-from)' }} />
                  ) : (
                    <span
                      className="text-base font-extrabold tabular-nums"
                      style={{ color: 'var(--accent-blue-from)' }}
                    >
                      {formatMoney(activePrice, currency)}
                    </span>
                  )}
                </div>
                <div className="text-[10px]" style={{ color: 'var(--text-subtle)' }}>
                  Fonte: Cardmarket EU (via TCGdex) ·{' '}
                  <a
                    href={buildCardmarketUrl(
                      liveDetail?.name || selectedCard.name,
                      liveDetail?.localId || selectedCard.localId,
                      language
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="underline font-semibold"
                    style={{ color: 'var(--accent-blue-from)' }}
                  >
                    Verifica su Cardmarket ↗
                  </a>
                </div>
              </div>
            </div>

            {/* Smart Printed-Variants Pills (shows ONLY variants that actually exist + live price per variant!) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold" style={{ color: 'var(--text-muted)' }}>
                  Variante stampata ({availableVariants.length === 1 ? 'unica' : 'scegli o verifica'}):
                </span>
                {availableVariants.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowVariantTip((v) => !v)}
                    className="font-bold inline-flex items-center gap-1"
                    style={{ color: 'var(--accent-blue-from)' }}
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>{showVariantTip ? 'Nascondi aiuto' : 'Come riconoscerla?'}</span>
                  </button>
                )}
              </div>

              <div
                className={`grid gap-2 ${
                  availableVariants.length === 1
                    ? 'grid-cols-1'
                    : availableVariants.length === 2
                      ? 'grid-cols-2'
                      : 'grid-cols-2 sm:grid-cols-3'
                }`}
              >
                {availableVariants.map((v) => {
                  const isSel = variant === v;
                  const vp = liveDetail?.pricing ? computeClientPrices(liveDetail.pricing, v) : null;
                  const vBase = vp ? (currency === 'USD' ? vp.usd : vp.eur) : null;
                  const vPrice =
                    vBase !== null ? Number((vBase * priceAdj.factor * langAdj.factor).toFixed(2)) : null;
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => {
                        setVariant(v);
                        setVariantAutoReason('');
                      }}
                      className={`px-3 py-2 rounded-2xl text-left transition flex flex-col justify-between ${
                        isSel ? 'soft-btn-primary' : 'soft-pill soft-pill-interactive'
                      }`}
                    >
                      <span className="text-[11px] font-bold leading-tight">
                        {getVariantLabel(v, liveDetail?.setId, selectedCard.tcgdexId)}
                      </span>
                      {vPrice !== null && (
                        <span className="text-xs font-extrabold tabular-nums mt-0.5 opacity-95">
                          {formatMoney(vPrice, currency)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {variantAutoReason && (
                <div
                  className="text-[11px] font-semibold flex items-center gap-1.5 px-1"
                  style={{ color: 'var(--accent-blue-from)' }}
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>{variantAutoReason}</span>
                </div>
              )}

              {showVariantTip && (
                <div
                  className="pocket-recess rounded-2xl px-3.5 py-2.5 text-[11px] leading-relaxed"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {variantTipText}
                </div>
              )}
            </div>

            {/* Language & Condition Selectors */}
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label="Lingua"
                value={language}
                onChange={(e) => setLanguage(e.target.value as CardLanguage)}
                className="soft-input px-3 py-2 rounded-xl text-xs font-semibold"
              >
                {(Object.keys(LANGUAGE_LABELS) as CardLanguage[]).map((l) => (
                  <option key={l} value={l}>
                    {LANGUAGE_LABELS[l]}
                  </option>
                ))}
              </select>

              <select
                aria-label="Condizione"
                value={condition}
                onChange={(e) => setCondition(e.target.value as CardCondition)}
                className="soft-input px-3 py-2 rounded-xl text-xs font-semibold"
              >
                {(Object.keys(CONDITION_LABELS) as CardCondition[]).map((c) => (
                  <option key={c} value={c}>
                    {CONDITION_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>

            {albums.length > 1 && (
              <div className="flex items-center justify-between gap-2 text-xs">
                <span style={{ color: 'var(--text-muted)' }}>Raccoglitore:</span>
                <select
                  value={albumId}
                  onChange={(e) => setAlbumId(e.target.value)}
                  className="soft-input px-3 py-1.5 rounded-full text-xs font-semibold"
                >
                  {albums.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Primary PokéBinder Tactile Actions */}
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={handleAddToCollection}
                className="soft-btn-primary w-full py-3.5 px-6 rounded-full font-display font-extrabold text-base inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : <PlusCircle className="w-5 h-5" />}
                <span>
                  {grade ? `Aggiungi alla collezione (${grade})` : 'Aggiungi alla collezione'}
                </span>
              </button>

              <div className="flex items-center justify-between pt-1 px-1">
                <button
                  type="button"
                  onClick={() => setShowGradingPicker((v) => !v)}
                  className="text-xs font-bold inline-flex items-center gap-1.5"
                  style={{ color: 'var(--accent-blue-from)' }}
                >
                  <Award className="w-4 h-4" />
                  <span>{grade ? `Gradata: ${grade} (cambia)` : 'Aggiungi carta gradata'}</span>
                </button>

                {typeof navigator.share === 'function' && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator
                        .share({
                          title: selectedCard.name,
                          text: `${selectedCard.name} (${selectedCard.setName} #${selectedCard.localId}) — ${formatMoney(activePrice, currency)}`,
                        })
                        .catch(() => undefined);
                    }}
                    className="soft-pill soft-pill-interactive text-xs font-semibold inline-flex items-center gap-1.5 px-3 py-1 rounded-full"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Condividi</span>
                  </button>
                )}
              </div>

              {showGradingPicker && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {GRADE_OPTIONS.map((g) => (
                    <button
                      key={g || 'none'}
                      type="button"
                      onClick={() => setGrade(g)}
                      className={`px-2.5 py-1 rounded-full text-xs font-bold transition ${
                        grade === g ? 'soft-btn-primary' : 'soft-pill'
                      }`}
                      style={grade === g ? undefined : { color: 'var(--text-muted)' }}
                    >
                      {g || 'Non gradata'}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== BOTTOM SHEET B: UNCERTAIN / MULTIPLE CARD PREVIEWS (POKÉBINDER THEME) ==================== */}
      {sheetMode === 'options' && (
        <div
          className="fixed inset-0 z-30 flex items-end sm:items-center justify-center"
          style={{ background: 'var(--modal-backdrop)' }}
          onClick={resumeNextScan}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="binder-sheet w-full max-w-lg rounded-t-3xl sm:rounded-3xl px-4 sm:px-5 pt-3 space-y-3.5 max-h-[90dvh] flex flex-col shadow-2xl"
            style={{
              color: 'var(--text-main)',
              paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))',
            }}
          >
            <div className="w-10 h-1 rounded-full mx-auto shrink-0 opacity-30" style={{ background: 'var(--text-muted)' }} />

            <div className="flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="font-display text-lg font-extrabold">Quale carta stai inquadrando?</h3>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Tocca l’anteprima della carta giusta per confermarla
                </p>
              </div>
              <button
                type="button"
                onClick={resumeNextScan}
                className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-bold shrink-0"
                style={{ color: 'var(--accent-blue-from)' }}
              >
                Riscansiona
              </button>
            </div>

            {/* Quick filter/search inside options */}
            <form onSubmit={handleManualCatalogSearch} className="flex gap-2 shrink-0">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cerca per nome o numero (es. Chandelure 018)..."
                className="soft-input flex-1 px-3.5 py-2 rounded-full text-xs"
              />
              <button
                type="submit"
                disabled={searchingCatalog}
                className="soft-btn-primary px-4 py-2 rounded-full text-xs font-extrabold"
              >
                {searchingCatalog ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Cerca'}
              </button>
            </form>

            {/* Visual Grid of Card Previews — just tap to select! */}
            <div className="overflow-y-auto pr-1 grid grid-cols-3 gap-3">
              {candidates.map((cand) => (
                <button
                  key={cand.tcgdexId}
                  type="button"
                  onClick={() => {
                    setSelectedCard(cand);
                    setSheetMode('single');
                  }}
                  className="text-left group focus:outline-none"
                >
                  <div className="pocket-recess p-1 rounded-xl">
                    <div className="card-sleeve aspect-[5/7] bg-black/10 relative">
                      <img
                        src={cand.officialThumb}
                        onError={(e) => {
                          if (e.currentTarget.src !== cand.fallbackThumb) {
                            e.currentTarget.src = cand.fallbackThumb;
                          }
                        }}
                        alt={cand.name}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </div>
                  <div className="mt-1.5 text-xs font-bold truncate">{cand.name}</div>
                  <div className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                    {cand.setName} · #{cand.localId}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleGalleryFile(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}
