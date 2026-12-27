/**
 * Canonical business categories shared by discovery, owner profile and admin
 * management. The database already stores `businesses.category`; these values
 * are the stable slugs used in API filters and localized by each client.
 */
export const BUSINESS_CATEGORIES = [
  'hotel',
  'restaurant',
  'cafe',
  'shop',
  'other',
] as const;

export type BusinessCategory = (typeof BUSINESS_CATEGORIES)[number];

const CATEGORY_ALIASES: Record<string, BusinessCategory> = {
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

/** Normalizes free text/slug/case/accents to a canonical category, or null. */
export function normalizeBusinessCategory(raw: unknown): BusinessCategory | null {
  if (typeof raw !== 'string') return null;
  const key = raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z]/g, '');
  if (!key) return null;
  return CATEGORY_ALIASES[key] ?? null;
}

/** Legacy/free-text categories fall back to `other` for filtering/display. */
export function businessCategoryKey(raw: unknown): BusinessCategory {
  return normalizeBusinessCategory(raw) ?? 'other';
}

/** Prisma filter fragment matching raw legacy values for a canonical key. */
export function categoryMatches(raw: unknown, category: BusinessCategory): boolean {
  return businessCategoryKey(raw) === category;
}
