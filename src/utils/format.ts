import type { AlbumTheme, CardCondition, CardEntry, CardLanguage, CardVariant, Currency } from '../types';
import { computeClientPrices } from './clientTcg';

export function formatMoney(value: number | null | undefined, currency: Currency = 'EUR'): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  return new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value));
}

export const CONDITION_MULTIPLIERS: Record<CardCondition, number> = {
  Mint: 1.15,
  NM: 1.0,
  EX: 0.75,
  GD: 0.55,
  LP: 0.42,
  PL: 0.25,
  Poor: 0.12,
};

export const GRADE_MULTIPLIERS: Record<string, number> = {
  'BGS 10': 3.5,
  'PSA 10': 2.8,
  'CGC 10': 2.5,
  'GRAAD 10': 2.1,
  'BGS 9.5': 1.85,
  'GRAAD 9.5': 1.6,
  'PSA 9': 1.35,
  'BGS 9': 1.3,
  'GRAAD 9': 1.2,
  'PSA 8': 1.05,
};

export function getPriceMultiplier(condition?: CardCondition, grade?: string): {
  factor: number;
  label: string;
} {
  const cleanGrade = (grade || '').trim();
  if (cleanGrade && GRADE_MULTIPLIERS[cleanGrade]) {
    const f = GRADE_MULTIPLIERS[cleanGrade];
    return { factor: f, label: `${cleanGrade} (×${f.toFixed(2).replace(/\.00$/, '')})` };
  }
  const cond = condition || 'NM';
  const f = CONDITION_MULTIPLIERS[cond] ?? 1.0;
  if (f === 1) return { factor: 1, label: 'NM (base)' };
  const pct = Math.round((f - 1) * 100);
  return { factor: f, label: `${cond} (${pct > 0 ? '+' : ''}${pct}%)` };
}

export function getCardBasePrice(
  card: Pick<CardEntry, 'pricing'> & { variant?: CardVariant },
  currency: Currency
): number | null {
  if (!card.pricing) return null;
  // Always derive dynamically from Cardmarket/TCGplayer buckets using the card's current variant
  const resolved =
    card.variant && (card.pricing.cardmarket || card.pricing.tcgplayer)
      ? computeClientPrices(card.pricing, card.variant)
      : card.pricing;
  return currency === 'USD' ? resolved.usd : resolved.eur;
}

export const LANGUAGE_MULTIPLIERS: Record<CardLanguage, number> = {
  en: 1.1,  // English commands ~+10% premium over mixed EU Cardmarket average
  fr: 1.05, // French holds strong EU collector demand
  it: 1.0,  // Italian tracks Cardmarket EU baseline
  de: 0.95, // German slightly below EN
  ja: 0.9,  // Japanese varies by set (~-10% average on standard prints)
  es: 0.85, // Spanish typically trades ~-15% below EU average
};

export function getLanguageMultiplier(language?: CardLanguage): {
  factor: number;
  label: string;
} {
  const lang = language || 'it';
  const f = LANGUAGE_MULTIPLIERS[lang] ?? 1.0;
  const pct = Math.round((f - 1) * 100);
  const name = LANGUAGE_LABELS[lang] || lang.toUpperCase();
  if (pct === 0) return { factor: 1, label: `${name} (base EU)` };
  return { factor: f, label: `${name} (${pct > 0 ? '+' : ''}${pct}%)` };
}

/** Direct Cardmarket search URL pre-filtered for the card's name, number & language */
export function buildCardmarketUrl(
  name: string,
  localId?: string,
  language: CardLanguage = 'it'
): string {
  const cmLangIds: Record<CardLanguage, number> = {
    en: 1,
    fr: 2,
    de: 3,
    es: 4,
    it: 5,
    ja: 7,
  };
  // Strip special Unicode symbols (☆, ★, δ) that break Cardmarket search queries on Gold Star / Delta Species cards
  const cleanName = String(name || '')
    .replace(/[★☆δ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const q = [cleanName, localId].filter(Boolean).join(' ').trim();
  const params = new URLSearchParams({
    searchString: q,
    language: String(cmLangIds[language] || 5),
  });
  return `https://www.cardmarket.com/it/Pokemon/Products/Singles?${params.toString()}`;
}

export function getCardUnitPrice(
  card: Pick<CardEntry, 'pricing'> & {
    variant?: CardVariant;
    condition?: CardCondition;
    grade?: string;
    language?: CardLanguage;
    customPrice?: number | null;
  },
  currency: Currency
): number | null {
  if (
    card.customPrice !== null &&
    card.customPrice !== undefined &&
    !Number.isNaN(Number(card.customPrice)) &&
    Number(card.customPrice) >= 0
  ) {
    return Number(Number(card.customPrice).toFixed(2));
  }
  const base = getCardBasePrice(card, currency);
  if (base === null || base === undefined) return null;
  const { factor: condFactor } = getPriceMultiplier(card.condition, card.grade);
  const { factor: langFactor } = getLanguageMultiplier(card.language);
  return Number((base * condFactor * langFactor).toFixed(2));
}

export function getCardTotalValue(
  card: Pick<
    CardEntry,
    'pricing' | 'quantity' | 'variant' | 'condition' | 'grade' | 'language' | 'customPrice'
  >,
  currency: Currency
): number {
  const unit = getCardUnitPrice(card, currency);
  if (!unit) return 0;
  return Number((unit * (card.quantity || 1)).toFixed(2));
}

export function getPrimaryCardImage(card: Pick<CardEntry, 'photoUrl' | 'officialImage'>, preferOfficial = false): string {
  if (preferOfficial) {
    return card.officialImage || card.photoUrl || '';
  }
  return card.photoUrl || card.officialImage || '';
}

export const VARIANT_LABELS: Record<CardVariant, string> = {
  normal: 'Normale',
  holo: 'Olografica (Holo)',
  reverse: 'Reverse Holo (o Timbro Set / Oro)',
  firstEdition: '1ª Edizione',
};

export function isExStampedEraSet(setId?: string, tcgdexId?: string): boolean {
  const id = (setId || tcgdexId?.split('-')[0] || '').toLowerCase();
  // EX Team Rocket Returns (ex7) through EX Power Keepers (ex16) used Set-Logo Stamped Reverse Holos (with Gold Name on Rares)
  return /^ex(?:7|8|9|10|11|12|13|14|15|16)$/.test(id);
}

export function isExEnergyFoilSet(setId?: string, tcgdexId?: string): boolean {
  const id = (setId || tcgdexId?.split('-')[0] || '').toLowerCase();
  // EX Hidden Legends (ex5) & EX FireRed & LeafGreen (ex6) used holographic Energy symbols inside the artwork box for Reverse Holos
  return /^ex(?:5|6)$/.test(id);
}

export function getVariantLabel(variant: CardVariant, setId?: string, tcgdexId?: string): string {
  if (variant === 'reverse') {
    if (isExStampedEraSet(setId, tcgdexId)) {
      return 'Reverse (Timbro Serie / Nome Oro)';
    }
    if (isExEnergyFoilSet(setId, tcgdexId)) {
      return 'Reverse (Simboli Energia Holo)';
    }
  }
  return VARIANT_LABELS[variant];
}

export const CONDITION_LABELS: Record<CardCondition, string> = {
  Mint: 'Mint (M)',
  NM: 'Near Mint (NM)',
  EX: 'Excellent (EX)',
  GD: 'Good (GD)',
  LP: 'Light Played (LP)',
  PL: 'Played (PL)',
  Poor: 'Poor (PO)',
};

export const LANGUAGE_LABELS: Record<CardLanguage, string> = {
  it: 'Italiano',
  en: 'English',
  ja: '日本語',
  fr: 'Français',
  de: 'Deutsch',
  es: 'Español',
};

export const ALBUM_THEMES: Record<
  AlbumTheme,
  {
    label: string;
    coverBg: string;
    textColor: string;
    bandColor: string;
    badgeBg: string;
  }
> = {
  crimson: {
    label: 'Rosso Kanto',
    coverBg: 'linear-gradient(155deg, #df4b42 0%, #b32821 100%)',
    textColor: '#ffffff',
    bandColor: '#245ec0',
    badgeBg: 'rgba(0,0,0,0.22)',
  },
  sapphire: {
    label: 'Blu Zaffiro',
    coverBg: 'linear-gradient(155deg, #3c7ee0 0%, #1c4791 100%)',
    textColor: '#ffffff',
    bandColor: '#f4b924',
    badgeBg: 'rgba(0,0,0,0.22)',
  },
  cream: {
    label: 'Perla & Oro',
    coverBg: 'linear-gradient(155deg, #fbf7ee 0%, #e4d8bf 100%)',
    textColor: '#362c1f',
    bandColor: '#c99738',
    badgeBg: 'rgba(54,44,31,0.10)',
  },
  emerald: {
    label: 'Verde Smeraldo',
    coverBg: 'linear-gradient(155deg, #2d8f68 0%, #17543c 100%)',
    textColor: '#ffffff',
    bandColor: '#e9c46a',
    badgeBg: 'rgba(0,0,0,0.22)',
  },
  obsidian: {
    label: 'Velluto Scuro',
    coverBg: 'linear-gradient(155deg, #30384b 0%, #171c28 100%)',
    textColor: '#f1f5f9',
    bandColor: '#c9a050',
    badgeBg: 'rgba(255,255,255,0.12)',
  },
};

export function formatRelativeDate(iso?: string | null): string {
  if (!iso) return 'mai';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'mai';
  return new Intl.DateTimeFormat('it-IT', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
