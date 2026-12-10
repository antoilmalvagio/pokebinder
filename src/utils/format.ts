import type { AlbumTheme, CardCondition, CardEntry, CardLanguage, CardVariant, Currency } from '../types';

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

export function getCardUnitPrice(card: Pick<CardEntry, 'pricing'>, currency: Currency): number | null {
  if (!card.pricing) return null;
  return currency === 'USD' ? card.pricing.usd : card.pricing.eur;
}

export function getCardTotalValue(card: Pick<CardEntry, 'pricing' | 'quantity'>, currency: Currency): number {
  const unit = getCardUnitPrice(card, currency);
  if (!unit) return 0;
  return unit * (card.quantity || 1);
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
  reverse: 'Reverse Holo',
  firstEdition: '1ª Edizione',
};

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
