/** Canonical categories shared with backend discovery (`common/categories.ts`). */
export const BUSINESS_CATEGORIES = [
  { key: 'hotel', label: 'Hotel' },
  { key: 'restaurant', label: 'Restaurant' },
  { key: 'cafe', label: 'Café' },
  { key: 'shop', label: 'Shop' },
  { key: 'other', label: 'Other' },
] as const;

export type BusinessCategoryKey = (typeof BUSINESS_CATEGORIES)[number]['key'];

const ALIASES: Record<string, BusinessCategoryKey> = {
  hotel: 'hotel',
  hotels: 'hotel',
  restaurant: 'restaurant',
  restaurants: 'restaurant',
  cafe: 'cafe',
  cafes: 'cafe',
  coffee: 'cafe',
  shop: 'shop',
  shops: 'shop',
  store: 'shop',
  stores: 'shop',
  other: 'other',
  others: 'other',
};

/** Maps legacy free-text/case/accent variants to a canonical key (or ''). */
export function normalizeBusinessCategory(raw: string | null | undefined): BusinessCategoryKey | '' {
  if (!raw) return '';
  const key = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/g, '');
  return ALIASES[key] ?? '';
}
