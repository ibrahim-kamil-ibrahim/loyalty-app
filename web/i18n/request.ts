import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';
import { routing } from './routing';

type Messages = { [key: string]: string | Messages };

function isMessages(value: unknown): value is Messages {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Deep merge API translation overrides over the bundled JSON messages. Only
// existing leaf keys are updated — API data can never invent new keys.
function mergeApiOverrides(
  bundled: Messages,
  apiData: Array<{ key: string; value: string }>,
): Messages {
  const result = JSON.parse(JSON.stringify(bundled)) as Messages;

  for (const entry of apiData) {
    if (!entry || typeof entry.key !== 'string' || typeof entry.value !== 'string') continue;
    const parts = entry.key.split('.');
    if (parts.length < 2) continue;

    let parent: Messages | null = result;
    for (let i = 0; i < parts.length - 1; i++) {
      const next: string | Messages | undefined = parent[parts[i]];
      if (!isMessages(next)) {
        parent = null;
        break;
      }
      parent = next;
    }
    if (!parent) continue;

    const leafKey = parts[parts.length - 1];
    if (typeof parent[leafKey] === 'string') {
      parent[leafKey] = entry.value;
    }
  }

  return result;
}

export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = hasLocale(routing.locales, requested)
    ? requested
    : routing.defaultLocale;

  const bundled = (await import(`../messages/${locale}.json`)).default as Messages;
  let messages = bundled;

  // Runtime-only: fetch Super Admin translation edits from the API with a
  // short timeout. Skipped during production prerender so static pages never
  // block on network; any failure falls back to the bundled JSON.
  if (process.env.NEXT_PHASE !== 'phase-production-build') {
    try {
      const baseUrl =
        process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);
      try {
        const response = await fetch(
          `${baseUrl.replace(/\/$/, '')}/api/v1/translations/i18n/${locale}`,
          { headers: { Accept: 'application/json' }, signal: controller.signal },
        );
        if (response.ok) {
          const apiData = (await response.json()) as unknown;
          if (Array.isArray(apiData)) {
            messages = mergeApiOverrides(bundled, apiData as Array<{ key: string; value: string }>);
          }
        }
      } finally {
        clearTimeout(timeoutId);
      }
    } catch {
      // Network failure/timeout: keep bundled translations.
    }
  }

  return { locale, messages };
});
