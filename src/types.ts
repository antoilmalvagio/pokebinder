export type Currency = 'EUR' | 'USD';
export type CardLanguage = 'it' | 'en' | 'ja' | 'fr' | 'de' | 'es';
export type CardVariant = 'normal' | 'holo' | 'reverse' | 'firstEdition';
export type CardCondition = 'Mint' | 'NM' | 'EX' | 'GD' | 'LP' | 'PL' | 'Poor';
export type AlbumTheme = 'crimson' | 'sapphire' | 'cream' | 'emerald' | 'obsidian';

export interface CardmarketPricing {
  updated: string | null;
  trend: number | null;
  avg: number | null;
  low: number | null;
  avg1: number | null;
  avg7: number | null;
  avg30: number | null;
  trendHolo: number | null;
  avgHolo: number | null;
  lowHolo: number | null;
}

export interface CardPricing {
  eur: number | null;
  usd: number | null;
  cardmarket: CardmarketPricing | null;
  tcgplayer: Record<string, {
    lowPrice?: number;
    midPrice?: number;
    highPrice?: number;
    marketPrice?: number;
    directLowPrice?: number;
  }> | null;
}

export interface Album {
  id: string;
  name: string;
  description: string;
  theme: AlbumTheme;
  createdAt: string;
}

export interface CardEntry {
  id: string;
  albumId: string;
  tcgdexId: string;
  name: string;
  setName: string;
  setId: string;
  localId: string;
  setTotal: number | null;
  rarity: string;
  types: string[];
  language: CardLanguage;
  variant: CardVariant;
  condition: CardCondition;
  grade?: string;
  wishlist?: boolean;
  quantity: number;
  purchasePrice: number | null;
  customPrice?: number | null;
  notes: string;
  photoUrl: string;
  officialImage: string;
  pricing: CardPricing;
  priceUpdatedAt: string;
  createdAt: string;
}

export interface TcgSearchResult {
  tcgdexId: string;
  lang: CardLanguage;
  localId: string;
  name: string;
  setId: string;
  setName: string;
  setTotal: number | null;
  setLogo: string | null;
  setSymbol: string | null;
  rarity: string;
  types: string[];
  hp: number | null;
  illustrator: string;
  category: string;
  officialImage: string;
  officialThumb: string;
  variants: Record<string, boolean>;
  pricing: CardPricing;
}

export interface AppSettings {
  currency: Currency;
  language: CardLanguage;
  hasGeminiKey: boolean;
}

export interface AppInfo {
  app: string;
  version: string;
  lanUrls: string[];
  settings: AppSettings;
}

export interface RecognitionResponse {
  engine: 'gemini-vision' | 'local-ocr-fallback';
  message?: string;
  extracted?: {
    name?: string;
    englishName?: string;
    localId?: string;
    setTotal?: number | null;
    setName?: string;
    language?: CardLanguage;
    variant?: CardVariant;
    estimatedCondition?: CardCondition;
    hp?: number | null;
    confidence?: number;
    notes?: string;
  };
  matches?: TcgSearchResult[];
}
