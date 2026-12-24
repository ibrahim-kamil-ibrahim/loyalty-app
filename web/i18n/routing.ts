import { defineRouting } from 'next-intl/routing';

export const locales = ['en', 'am', 'om', 'so'] as const;
export type Locale = (typeof locales)[number];

export const routing = defineRouting({
  locales,
  defaultLocale: 'en',
  // Every page is explicitly prefixed: /en, /am, /om.
  localePrefix: 'always',
});
