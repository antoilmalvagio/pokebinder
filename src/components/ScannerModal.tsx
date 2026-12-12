import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Award,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Flashlight,
  HelpCircle,
  Images,
  Loader2,
  Pencil,
  PlusCircle,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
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
import {
  CATALOG_ERA_OPTIONS,
  CATALOG_TYPE_OPTIONS,
  getCatalogSuggestions,
  searchFullCatalog,
  type CatalogEraFilter,
  type CatalogSuggestion,
  type CatalogTypeFilter,
} from '../utils/catalogSearch';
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
  initialMode?: 'camera' | 'gallery';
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

const CATALOG_PAGE_SIZE = 24;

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
  initialMode = 'camera',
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
  const recentFramesRef = useRef<VisualMatchCandidate[][]>([]);
  const emptyFramesRef = useRef(0);

  const [inputMode, setInputMode] = useState<InputMode>(initialMode);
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

  // Manual catalog search with Type/Rarity + Era filters, Live Suggestions & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<CatalogSuggestion[]>([]);
  const [typeFilter, setTypeFilter] = useState<CatalogTypeFilter>('all');
  const [eraFilter, setEraFilter] = useState<CatalogEraFilter>('all');
  const [catalogResults, setCatalogResults] = useState<VisualMatchCandidate[]>([]);
  const [catalogActive, setCatalogActive] = useState(false);
  const [catalogPage, setCatalogPage] = useState(1);
  const [searchingCatalog, setSearchingCatalog] = useState(false);
  const [searchAttempted, setSearchAttempted] = useState(false);
  const searchSeqRef = useRef(0);
  const galleryScrollRef = useRef<HTMLDivElement>(null);
  const optionsGridRef = useRef<HTMLDivElement>(null);

  // Quick customization before adding
  const [albumId, setAlbumId] = useState(defaultAlbumId);
  const [language, setLanguage] = useState<CardLanguage>(defaultLanguage);
  const [variant, setVariant] = useState<CardVariant>('holo');
  const [condition, setCondition] = useState<CardCondition>('NM');
  const [grade, setGrade] = useState('');
  const [customPriceInput, setCustomPriceInput] = useState('');
  const [showCustomPriceField, setShowCustomPriceField] = useState(false);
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
    setCustomPriceInput('');
    setShowCustomPriceField(false);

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
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingMode } },
          audio: false,
        });
      }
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

  /** Silently freezes the detected 5:7 card crop from video as a File so user keeps a clean card photo */
  const captureCurrentVideoFrame = useCallback(
    async (
      roiCrop?: { video: HTMLVideoElement; x: number; y: number; w: number; h: number } | null,
      detectedBox?: { x: number; y: number; w: number; h: number } | null
    ) => {
      const baseCrop = roiCrop || getVideoGuideCrop(0);
      if (!baseCrop) return;

      let sx = baseCrop.x;
      let sy = baseCrop.y;
      let sw = baseCrop.w;
      let sh = baseCrop.h;
      if (roiCrop && detectedBox && detectedBox.w > 0.35 && detectedBox.h > 0.35) {
        sx = roiCrop.x + detectedBox.x * roiCrop.w;
        sy = roiCrop.y + detectedBox.y * roiCrop.h;
        sw = detectedBox.w * roiCrop.w;
        sh = detectedBox.h * roiCrop.h;
      }

      const canvas = document.createElement('canvas');
      canvas.width = 700;
      canvas.height = 980;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(baseCrop.video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.9));
      if (!blob) return;
      const file = new File([blob], `scan-${Date.now()}.jpg`, { type: 'image/jpeg' });
      setCapturedFile(file);
      setCapturedPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(file);
      });
    },
    [getVideoGuideCrop]
  );

  // 3. CONTINUOUS ZERO-CLICK LIVE AUTO-SCANNER LOOP (~3 scans/sec with multi-frame temporal voting)
  useEffect(() => {
    if (inputMode !== 'camera' || !cameraReady || !dbReady || sheetMode !== 'none') {
      return;
    }

    const mergeTemporalCandidates = (frames: VisualMatchCandidate[][]) => {
      const map = new Map<
        string,
        { cand: VisualMatchCandidate; sumScore: number; bestScore: number; hits: number }
      >();
      for (const list of frames) {
        for (const c of list) {
          const prev = map.get(c.tcgdexId);
          if (prev) {
            prev.sumScore += c.score;
            if (c.score > prev.bestScore) {
              prev.bestScore = c.score;
              prev.cand = c;
            }
            prev.hits += 1;
          } else {
            map.set(c.tcgdexId, { cand: c, sumScore: c.score, bestScore: c.score, hits: 1 });
          }
        }
      }
      return Array.from(map.values())
        .map((entry) => {
          const mean = entry.sumScore / entry.hits;
          const temporalScore = mean * 0.62 + entry.bestScore * 0.38 + (entry.hits - 1) * 1.4;
          return {
            candidate: {
              ...entry.cand,
              score: Math.round(temporalScore * 10) / 10,
            },
            hits: entry.hits,
            bestScore: entry.bestScore,
          };
        })
        .sort((a, b) => b.candidate.score - a.candidate.score);
    };

    const timer = window.setInterval(async () => {
      if (scanningBusyRef.current) return;
      if (Date.now() < cooldownUntilRef.current) return;

      const video = videoRef.current;
      if (video && video.paused) {
        video.play().catch(() => undefined);
      }

      const crop = getVideoGuideCrop(0.12);
      if (!crop) return;

      scanningBusyRef.current = true;
      try {
        const res = await matchCardRegion(crop.video, crop.x, crop.y, crop.w, crop.h, true);

        if (res.isMoving) {
          setCardDetectedInFrame(true);
          setLiveHint('Stabilizza un attimo l’inquadratura...');
          // Keep only the most recent frame instead of hard-wiping progress on micro movement
          recentFramesRef.current = recentFramesRef.current.slice(-1);
          return;
        }

        if (!res.hasCard || !res.topMatch) {
          emptyFramesRef.current += 1;
          if (emptyFramesRef.current >= 2) {
            setCardDetectedInFrame(false);
            setLiveHint('Allinea la carta nella cornice (anche dal raccoglitore)...');
            recentFramesRef.current = [];
          }
          return;
        }

        emptyFramesRef.current = 0;
        setCardDetectedInFrame(true);

        // Push current frame candidates into rolling 3-frame temporal window
        recentFramesRef.current = [...recentFramesRef.current.slice(-2), res.candidates];
        const merged = mergeTemporalCandidates(recentFramesRef.current);
        const topEntry = merged[0];
        if (!topEntry) return;

        const topCand = topEntry.candidate;
        const nextDistinct = merged.find(
          (m) => m.candidate.tcgdexId !== topCand.tcgdexId && m.candidate.name !== topCand.name
        );
        const margin = nextDistinct ? topCand.score - nextDistinct.candidate.score : 10;
        const setAmbiguous = merged[1] ? topCand.score - merged[1].candidate.score < 1.1 : false;

        // Confident auto-lock: either seen consistently across >=2 frames with clear margin, or ultra-high single-frame match
        const temporalConfident =
          !setAmbiguous &&
          ((topEntry.hits >= 2 && topCand.score >= 80.5 && margin >= 2.2) ||
            (res.confident && topCand.score >= 86.5 && margin >= 4.2));

        if (temporalConfident) {
          await captureCurrentVideoFrame(crop, res.detectedBox);
          setCandidates(merged.slice(0, 12).map((m) => m.candidate));
          setSelectedCard(topCand);
          setShowCapturedPhoto(false);
          setSheetMode('single');
          recentFramesRef.current = [];
          return;
        }

        if (topEntry.hits >= 1 && topCand.score >= 79.0) {
          setLiveHint(`Riconoscimento: ${topCand.name}...`);
        }

        // Uncertain / multiple visually close cards (e.g. heavy foil glare or same-art reprint):
        // Open visual 3-column preview grid once a real stationary card repeats across frames!
        const hasRepeatingCandidate = merged.slice(0, 5).some((m) => m.hits >= 2);
        if (recentFramesRef.current.length >= 3 && hasRepeatingCandidate && topCand.score >= 76.2) {
          await captureCurrentVideoFrame(crop, res.detectedBox);
          setCandidates(merged.slice(0, 12).map((m) => m.candidate));
          setSelectedCard(topCand);
          setSheetMode('options');
          recentFramesRef.current = [];
          return;
        }

        if (topCand.score < 76.2) {
          setLiveHint('Avvicina o centra i bordi della carta nella cornice...');
        } else {
          setLiveHint('Carta rilevata — verifica dettagli...');
        }
      } catch {
        // Ignore transient frame read errors
      } finally {
        scanningBusyRef.current = false;
      }
    }, 340);

    return () => window.clearInterval(timer);
  }, [inputMode, cameraReady, dbReady, sheetMode, getVideoGuideCrop, captureCurrentVideoFrame]);

  /** Manual instant trigger ("Mostra opzioni") in case user wants immediate selection */
  const handleManualShowOptions = async () => {
    const crop = getVideoGuideCrop(0.12);
    if (!crop || !dbReady) return;
    const res = await matchCardRegion(crop.video, crop.x, crop.y, crop.w, crop.h, false);
    await captureCurrentVideoFrame(crop, res.detectedBox);
    setCandidates(res.candidates);
    setSelectedCard(res.topMatch);
    setSheetMode(res.confident && res.topMatch ? 'single' : 'options');
  };

  /** Gallery uploaded photo -> instant 22,120-card visual match + auto card crop */
  const handleGalleryFile = async (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const rawUrl = URL.createObjectURL(file);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = rawUrl;
      });

      const res = await matchCardRegion(img, 0, 0, img.naturalWidth, img.naturalHeight, false);

      let finalFile = file;
      let finalUrl = rawUrl;
      if (
        res.detectedBox &&
        res.detectedBox.w > 0.3 &&
        res.detectedBox.h > 0.3 &&
        (res.detectedBox.w < 0.93 || res.detectedBox.h < 0.93)
      ) {
        const canvas = document.createElement('canvas');
        canvas.width = 700;
        canvas.height = 980;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(
            img,
            res.detectedBox.x * img.naturalWidth,
            res.detectedBox.y * img.naturalHeight,
            res.detectedBox.w * img.naturalWidth,
            res.detectedBox.h * img.naturalHeight,
            0,
            0,
            canvas.width,
            canvas.height
          );
          const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
          if (blob) {
            finalFile = new File([blob], `card-${Date.now()}.jpg`, { type: 'image/jpeg' });
            finalUrl = URL.createObjectURL(finalFile);
            URL.revokeObjectURL(rawUrl);
          }
        }
      }

      setCapturedFile(finalFile);
      setCapturedPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return finalUrl;
      });
      setCandidates(res.candidates);
      setSelectedCard(res.topMatch);
      setShowCapturedPhoto(false);
      setSheetMode(res.confident && res.topMatch ? 'single' : 'options');
    } catch {
      URL.revokeObjectURL(rawUrl);
    }
  };

  const runCatalogSearch = useCallback(
    async (
      nextQuery: string,
      nextType: CatalogTypeFilter,
      nextEra: CatalogEraFilter
    ) => {
      const hasCriteria =
        nextQuery.trim().length > 0 || nextType !== 'all' || nextEra !== 'all';
      if (!hasCriteria) {
        setCatalogActive(false);
        setCatalogResults([]);
        setCatalogPage(1);
        setSearchAttempted(false);
        return;
      }

      const seq = ++searchSeqRef.current;
      setSearchingCatalog(true);
      setCatalogActive(true);
      setSearchAttempted(true);
      try {
        const res = await searchFullCatalog({
          query: nextQuery,
          typeFilter: nextType,
          eraFilter: nextEra,
        });
        if (seq !== searchSeqRef.current) return;
        setCatalogResults(res.items);
        setCatalogPage(1);
      } catch {
        if (seq !== searchSeqRef.current) return;
        // Fallback to live TCGdex search if local metadata failed to load
        try {
          const fallback = await api.searchTcg({ q: nextQuery.trim(), lang: language });
          if (seq !== searchSeqRef.current) return;
          setCatalogResults(
            fallback.results.map((r) => ({
              tcgdexId: r.tcgdexId,
              name: r.name,
              setName: r.setName,
              localId: r.localId,
              officialImage: r.officialImage,
              officialThumb: r.officialThumb || r.officialImage,
              fallbackImage: r.officialImage,
              fallbackThumb: r.officialThumb || r.officialImage,
              score: 100,
            }))
          );
          setCatalogPage(1);
        } catch {
          setCatalogResults([]);
        }
      } finally {
        if (seq === searchSeqRef.current) setSearchingCatalog(false);
      }
    },
    [language]
  );

  const handleManualCatalogSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    await runCatalogSearch(searchQuery, typeFilter, eraFilter);
  };

  const handleSelectTypeFilter = (nextType: CatalogTypeFilter) => {
    setTypeFilter(nextType);
    void runCatalogSearch(searchQuery, nextType, eraFilter);
  };

  const handleSelectEraFilter = (nextEra: CatalogEraFilter) => {
    setEraFilter(nextEra);
    void runCatalogSearch(searchQuery, typeFilter, nextEra);
  };

  const handleResetCatalogFilters = () => {
    setSearchQuery('');
    setSuggestions([]);
    setTypeFilter('all');
    setEraFilter('all');
    setCatalogResults([]);
    setCatalogActive(false);
    setCatalogPage(1);
    setSearchAttempted(false);
  };

  // Live type-ahead autocomplete suggestions + debounced instant search as user types
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      if (trimmed.length === 0 && typeFilter === 'all' && eraFilter === 'all') {
        setCatalogActive(false);
        setCatalogResults([]);
        setSearchAttempted(false);
      }
      return;
    }

    let cancelled = false;
    getCatalogSuggestions(trimmed, eraFilter, 8)
      .then((list) => {
        if (!cancelled) {
          const lower = trimmed.toLowerCase();
          setSuggestions(list.filter((s) => s.query.toLowerCase() !== lower));
        }
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      });

    const debounce = window.setTimeout(() => {
      if (!cancelled) {
        void runCatalogSearch(trimmed, typeFilter, eraFilter);
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(debounce);
    };
  }, [searchQuery, eraFilter, typeFilter, runCatalogSearch]);

  const handlePickSuggestion = (sugg: CatalogSuggestion) => {
    setSearchQuery(sugg.query);
    setSuggestions([]);
    void runCatalogSearch(sugg.query, typeFilter, eraFilter);
  };

  const goToCatalogPage = (nextPage: number, target: 'gallery' | 'options') => {
    setCatalogPage(nextPage);
    if (target === 'gallery') {
      galleryScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      optionsGridRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const resumeNextScan = () => {
    setSheetMode('none');
    setShowGradingPicker(false);
    setGrade('');
    setSearchQuery('');
    setTypeFilter('all');
    setEraFilter('all');
    setCatalogResults([]);
    setCatalogActive(false);
    setCatalogPage(1);
    setSearchAttempted(false);
    setSelectedCard(null);
    setLiveDetail(null);
    setCapturedFile(null);
    setCapturedPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    resetMotionTracker();
    recentFramesRef.current = [];
    emptyFramesRef.current = 0;
    // 900ms cooldown so user has time to swap cards without re-scanning the previous card
    cooldownUntilRef.current = Date.now() + 900;
    setLiveHint('Pronto per la prossima carta...');
  };

  /** Tap on viewfinder to ensure continuous autofocus and reset temporal buffer without locking lens */
  const handleRefocusTap = async () => {
    resetMotionTracker();
    recentFramesRef.current = [];
    emptyFramesRef.current = 0;
    setLiveHint('Messa a fuoco continua attiva...');
    const track = streamRef.current?.getVideoTracks()[0];
    const caps = track?.getCapabilities?.() as MediaTrackCapabilities & { focusMode?: string[] };
    if (track && caps?.focusMode?.includes('continuous')) {
      try {
        await track.applyConstraints({
          advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
        });
      } catch {
        // Ignore if hardware rejects focus constraint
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
      const cleanCustom = customPriceInput.trim().replace(',', '.');
      if (cleanCustom !== '' && !Number.isNaN(Number(cleanCustom)) && Number(cleanCustom) >= 0) {
        fd.append('customPrice', cleanCustom);
      }
      fd.append('quantity', '1');

      const created = await api.addCard(fd);
      onCardAdded(created);
      setAddedCount((c) => c + 1);
      setAddedToast(`${created.name} aggiunta alla collezione!`);

      if (inputMode === 'camera') {
        resumeNextScan();
      } else {
        // Stay on "Cerca / Aggiungi" so the user can add multiple cards in a row without reopening!
        setSheetMode('none');
        setShowGradingPicker(false);
        setGrade('');
        setCustomPriceInput('');
        setShowCustomPriceField(false);
        setSelectedCard(null);
        setLiveDetail(null);
        setCapturedFile(null);
        setCapturedPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return '';
        });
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
  const autoPrice =
    basePrice !== null ? Number((basePrice * priceAdj.factor * langAdj.factor).toFixed(2)) : null;
  const cleanCustomStr = customPriceInput.trim().replace(',', '.');
  const parsedCustomInput =
    cleanCustomStr !== '' && !Number.isNaN(Number(cleanCustomStr)) && Number(cleanCustomStr) >= 0
      ? Number(Number(cleanCustomStr).toFixed(2))
      : null;
  const activePrice = parsedCustomInput !== null ? parsedCustomInput : autoPrice;
  const needsManualHint =
    !loadingPrice && Boolean(liveDetail) && (autoPrice === null || !liveDetail?.pricing?.cardmarket);
  const variantTipText = getContextualVariantTip(
    liveDetail?.setId,
    liveDetail?.setName || selectedCard?.setName,
    selectedCard?.tcgdexId,
    availableVariants
  );

  // Paginated list for manual catalog search (all matching cards, 24 per page) or camera visual matches
  const activeResultsList = catalogActive ? catalogResults : candidates;
  const totalCatalogPages = Math.max(1, Math.ceil(activeResultsList.length / CATALOG_PAGE_SIZE));
  const safeCatalogPage = Math.min(catalogPage, totalCatalogPages);
  const pagedResultsList = activeResultsList.slice(
    (safeCatalogPage - 1) * CATALOG_PAGE_SIZE,
    safeCatalogPage * CATALOG_PAGE_SIZE
  );
  const hasActiveFilters = typeFilter !== 'all' || eraFilter !== 'all';

  const closeSheet = () => {
    if (inputMode === 'gallery') {
      setSheetMode('none');
      setShowGradingPicker(false);
      setGrade('');
    } else {
      resumeNextScan();
    }
  };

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
            <Search className="w-3.5 h-3.5" />
            <span>Cerca / Aggiungi</span>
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
            <div className="absolute inset-0 flex flex-col items-center justify-center p-4 pointer-events-none">
              <div
                ref={guideBoxRef}
                className={`relative w-[74vw] max-w-[285px] max-h-[62vh] aspect-[5/7] rounded-2xl transition-transform duration-200 ${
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

      {/* ==================== MANUAL CATALOG SEARCH & GALLERY MODE (NO CAMERA NEEDED!) ==================== */}
      {inputMode === 'gallery' && sheetMode === 'none' && (
        <div
          ref={galleryScrollRef}
          className="flex-1 overflow-y-auto px-4 sm:px-5 pt-3.5 max-w-2xl w-full mx-auto space-y-3.5"
          style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
        >
          {/* Full Catalog Search Bar + Instant Suggestions + Type/Rarity & Era Filters */}
          <div className="space-y-2.5">
            <form onSubmit={handleManualCatalogSearch} className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-300">
                Cerca e aggiungi una carta senza fotocamera:
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Inizia a scrivere: Golem, Deoxys, Groudon, 35/100..."
                    className="w-full pl-4 pr-9 py-2.5 rounded-full bg-white/10 border border-white/15 text-base sm:text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Cancella ricerca"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-300"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={searchingCatalog}
                  className="px-4 sm:px-5 py-2.5 rounded-full bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 shrink-0"
                >
                  {searchingCatalog ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  <span>Cerca</span>
                </button>
              </div>
            </form>

            {/* Live Type-Ahead Autocomplete Suggestions */}
            {suggestions.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                <span className="text-[10px] font-bold uppercase tracking-wide text-sky-300 shrink-0">
                  Suggerimenti:
                </span>
                {suggestions.map((s) => (
                  <button
                    key={`${s.kind}-${s.label}`}
                    type="button"
                    onClick={() => handlePickSuggestion(s)}
                    className="px-2.5 py-1 rounded-full bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-[11px] font-bold text-sky-100 whitespace-nowrap shrink-0 inline-flex items-center gap-1"
                  >
                    <span>{s.label}</span>
                    <span className="text-[10px] text-sky-300/80">
                      {s.kind === 'set' ? '· Set' : `(${s.count})`}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Filter Row 1: Tipologia / Rarità */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
                <SlidersHorizontal className="w-3 h-3" />
                <span>Tipologia / Rarità:</span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                {CATALOG_TYPE_OPTIONS.map((opt) => {
                  const active = typeFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectTypeFilter(opt.id)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap transition shrink-0 ${
                        active
                          ? 'bg-sky-400 text-slate-950'
                          : 'bg-white/10 text-slate-200 hover:bg-white/15'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Filter Row 2: Era / Periodo */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {CATALOG_ERA_OPTIONS.map((opt) => {
                const active = eraFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectEraFilter(opt.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap transition shrink-0 border ${
                      active
                        ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compact Optional Gallery Photo Upload Trigger */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) handleGalleryFile(f);
            }}
            className="w-full rounded-2xl border border-dashed border-white/20 hover:border-sky-400 bg-white/[0.04] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Upload className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="text-xs font-semibold text-slate-300 truncate">
                Oppure carica una foto dalla Galleria per riconoscerla
              </span>
            </div>
            <Images className="w-4 h-4 text-slate-400 shrink-0" />
          </button>

          {/* Results Summary Bar */}
          {(activeResultsList.length > 0 || searchAttempted || searchingCatalog) && (
            <div className="flex items-center justify-between gap-2 text-xs text-slate-300 pt-0.5">
              <span>
                {searchingCatalog ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                    Ricerca nel catalogo...
                  </span>
                ) : activeResultsList.length > 0 ? (
                  <>
                    <strong className="text-white">{activeResultsList.length}</strong>{' '}
                    {activeResultsList.length === 1 ? 'carta trovata' : 'carte trovate'}
                    {totalCatalogPages > 1 && (
                      <span className="text-slate-400">
                        {' '}· Pagina {safeCatalogPage} di {totalCatalogPages}
                      </span>
                    )}
                  </>
                ) : (
                  'Nessuna carta trovata con questi filtri'
                )}
              </span>

              {(hasActiveFilters || searchQuery.trim()) && (
                <button
                  type="button"
                  onClick={handleResetCatalogFilters}
                  className="text-[11px] font-bold text-sky-400 hover:text-sky-300 shrink-0"
                >
                  Azzera filtri
                </button>
              )}
            </div>
          )}

          {/* Paginated 3-column Visual Grid */}
          {pagedResultsList.length > 0 && (
            <>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 sm:gap-3">
                {pagedResultsList.map((c) => (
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
                        loading="lazy"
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

              {totalCatalogPages > 1 && (
                <div className="flex items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    disabled={safeCatalogPage <= 1}
                    onClick={() => goToCatalogPage(safeCatalogPage - 1, 'gallery')}
                    className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-35 text-xs font-bold inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Prec</span>
                  </button>

                  <span className="text-xs font-bold text-slate-300 tabular-nums">
                    Pagina {safeCatalogPage} / {totalCatalogPages}
                  </span>

                  <button
                    type="button"
                    disabled={safeCatalogPage >= totalCatalogPages}
                    onClick={() => goToCatalogPage(safeCatalogPage + 1, 'gallery')}
                    className="px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-35 text-xs font-bold inline-flex items-center gap-1"
                  >
                    <span>Succ</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ==================== BOTTOM SHEET A: CONFIDENT SINGLE CARD (POKÉBINDER THEME) ==================== */}
      {sheetMode === 'single' && selectedCard && (
        <div
          className="fixed inset-0 z-30 flex items-end sm:items-center justify-center"
          style={{ background: 'var(--modal-backdrop)' }}
          onClick={closeSheet}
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
                <div className="pt-1.5 inline-flex flex-wrap items-center justify-center gap-2">
                  <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full pocket-recess">
                    <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                      {parsedCustomInput !== null
                        ? 'Valore manuale:'
                        : `${priceAdj.label} · ${langAdj.label}:`}
                    </span>
                    {loadingPrice ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--accent-blue-from)' }} />
                    ) : activePrice !== null ? (
                      <span
                        className="text-base font-extrabold tabular-nums"
                        style={{ color: 'var(--accent-blue-from)' }}
                      >
                        {formatMoney(activePrice, currency)}
                      </span>
                    ) : (
                      <span className="text-xs font-extrabold text-amber-600 dark:text-amber-400">
                        Valore non disp.
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCustomPriceField((v) => !v)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 ${
                      showCustomPriceField || parsedCustomInput !== null
                        ? 'soft-btn-primary'
                        : 'soft-pill soft-pill-interactive'
                    }`}
                    style={
                      showCustomPriceField || parsedCustomInput !== null
                        ? undefined
                        : { color: 'var(--accent-blue-from)' }
                    }
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Cambia prezzo</span>
                  </button>
                </div>
                <div className="text-[10px] space-y-1" style={{ color: 'var(--text-subtle)' }}>
                  <div>
                    {loadingPrice ? (
                      <span>Caricamento quotazione...</span>
                    ) : parsedCustomInput !== null ? (
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        Valore inserito manualmente da te
                      </span>
                    ) : autoPrice === null ? (
                      <span className="font-bold text-amber-600 dark:text-amber-400">
                        ⚠️ Valore automatico non disponibile su TCGdex
                      </span>
                    ) : liveDetail?.pricing?.cardmarket ? (
                      <span>Fonte: Cardmarket EU (via TCGdex)</span>
                    ) : (
                      <span className="font-bold text-amber-600 dark:text-amber-400">
                        ⚠️ Stima da TCGplayer US (Cardmarket EU non disp.)
                      </span>
                    )}{' '}
                    ·{' '}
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
                    {!needsManualHint && !showCustomPriceField && (
                      <>
                        {' '}·{' '}
                        <button
                          type="button"
                          onClick={() => setShowCustomPriceField(true)}
                          className="underline font-semibold"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          Inserisci a mano
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Inline Manual Price Entry — automatically visible when automatic pricing is missing or US-only! */}
                {(needsManualHint || showCustomPriceField || customPriceInput !== '') && (
                  <div className="w-full max-w-xs mx-auto pt-1.5">
                    <div className="rounded-2xl px-3 py-2 bg-amber-500/10 border border-amber-500/25 space-y-1.5 text-left">
                      <label className="block text-[11px] font-bold text-amber-700 dark:text-amber-300">
                        {autoPrice === null
                          ? `Inserisci il valore a mano (${currency}):`
                          : `Vuoi correggere il valore a mano? (${currency})`}
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={customPriceInput}
                          onChange={(e) => setCustomPriceInput(e.target.value)}
                          placeholder={autoPrice !== null ? `Auto: ${autoPrice.toFixed(2)}` : 'Es. 450,00'}
                          className="soft-input flex-1 min-w-0 px-3 py-1.5 rounded-xl text-sm font-mono font-bold"
                        />
                        {customPriceInput && (
                          <button
                            type="button"
                            onClick={() => setCustomPriceInput('')}
                            className="soft-pill px-2.5 py-1.5 rounded-xl text-[11px] font-bold shrink-0"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            Auto
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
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
          onClick={closeSheet}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="binder-sheet w-full max-w-lg rounded-t-3xl sm:rounded-3xl px-4 sm:px-5 pt-3 space-y-2.5 max-h-[92dvh] flex flex-col shadow-2xl"
            style={{
              color: 'var(--text-main)',
              paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
            }}
          >
            <div className="w-10 h-1 rounded-full mx-auto shrink-0 opacity-30" style={{ background: 'var(--text-muted)' }} />

            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="font-display text-base sm:text-lg font-extrabold truncate">
                  {catalogActive ? 'Risultati catalogo' : 'Quale carta stai inquadrando?'}
                </h3>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {catalogActive
                    ? `${activeResultsList.length} ${activeResultsList.length === 1 ? 'carta' : 'carte'} · Pagina ${safeCatalogPage}/${totalCatalogPages}`
                    : 'Tocca l’anteprima giusta o cerca manualmente qui sotto'}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {catalogActive && candidates.length > 0 && inputMode === 'camera' && (
                  <button
                    type="button"
                    onClick={handleResetCatalogFilters}
                    className="soft-pill soft-pill-interactive px-2.5 py-1.5 rounded-full text-[11px] font-bold"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Match camera
                  </button>
                )}
                <button
                  type="button"
                  onClick={closeSheet}
                  className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-bold"
                  style={{ color: 'var(--accent-blue-from)' }}
                >
                  {inputMode === 'gallery' ? 'Chiudi' : 'Riscansiona'}
                </button>
              </div>
            </div>

            {/* Quick Search + Type/Rarity & Era Filters inside options sheet */}
            <div className="space-y-2 shrink-0">
              <form onSubmit={handleManualCatalogSearch} className="flex gap-2">
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Es. Golem, Deoxys, Ivysaur 35..."
                  className="soft-input flex-1 min-w-0 px-3.5 py-2 rounded-full text-xs"
                />
                <button
                  type="submit"
                  disabled={searchingCatalog}
                  className="soft-btn-primary px-4 py-2 rounded-full text-xs font-extrabold shrink-0"
                >
                  {searchingCatalog ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Cerca'}
                </button>
              </form>

              {suggestions.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                  {suggestions.map((s) => (
                    <button
                      key={`opt-${s.kind}-${s.label}`}
                      type="button"
                      onClick={() => handlePickSuggestion(s)}
                      className="soft-pill soft-pill-interactive px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0"
                      style={{ color: 'var(--accent-blue-from)' }}
                    >
                      {s.label} {s.kind === 'set' ? '· Set' : `(${s.count})`}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                {CATALOG_TYPE_OPTIONS.map((opt) => {
                  const active = typeFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectTypeFilter(opt.id)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 transition ${
                        active ? 'soft-btn-primary' : 'soft-pill soft-pill-interactive'
                      }`}
                      style={active ? undefined : { color: 'var(--text-muted)' }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                {CATALOG_ERA_OPTIONS.map((opt) => {
                  const active = eraFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectEraFilter(opt.id)}
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold whitespace-nowrap shrink-0 transition ${
                        active ? 'soft-btn-primary' : 'pocket-recess'
                      }`}
                      style={active ? undefined : { color: 'var(--text-muted)' }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Visual Grid of Card Previews — just tap to select! */}
            <div ref={optionsGridRef} className="overflow-y-auto overscroll-contain pr-1 flex-1 min-h-0">
              {searchingCatalog ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--accent-blue-from)' }} />
                  <span>Ricerca nel catalogo completo...</span>
                </div>
              ) : pagedResultsList.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <p className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Nessuna carta trovata con questi filtri.
                  </p>
                  {(hasActiveFilters || searchQuery.trim()) && (
                    <button
                      type="button"
                      onClick={handleResetCatalogFilters}
                      className="soft-pill soft-pill-interactive px-3.5 py-1.5 rounded-full text-xs font-bold"
                      style={{ color: 'var(--accent-blue-from)' }}
                    >
                      Azzera filtri
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2.5 pb-1">
                  {pagedResultsList.map((cand) => (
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
              )}
            </div>

            {/* Pagination Footer inside Options Sheet */}
            {totalCatalogPages > 1 && (
              <div
                className="flex items-center justify-between gap-2 pt-2 border-t shrink-0"
                style={{ borderColor: 'var(--divider)' }}
              >
                <button
                  type="button"
                  disabled={safeCatalogPage <= 1}
                  onClick={() => goToCatalogPage(safeCatalogPage - 1, 'options')}
                  className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1 disabled:opacity-35"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prec</span>
                </button>

                <span className="text-xs font-bold tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  Pagina {safeCatalogPage} / {totalCatalogPages}
                </span>

                <button
                  type="button"
                  disabled={safeCatalogPage >= totalCatalogPages}
                  onClick={() => goToCatalogPage(safeCatalogPage + 1, 'options')}
                  className="soft-pill soft-pill-interactive px-3 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1 disabled:opacity-35"
                >
                  <span>Succ</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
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
