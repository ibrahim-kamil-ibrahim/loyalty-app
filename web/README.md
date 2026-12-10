# Web — Loyalty Coin Platform (owner & super admin console)

Next.js 16 (App Router) + React 19 + Tailwind CSS 4 + next-intl.

See the repo root [README](../README.md) for setup and [CLAUDE.md](../CLAUDE.md)
for rules and conventions.

```bash
npm install
npm run dev        # http://localhost:3000
npm run build
npm run lint
npm run typecheck
```

## Structure

```
app/
  [locale]/          all pages live here: /en, /am, /om
  globals.css        Tailwind 4 tokens (--brand, --accent, ...)
  icon.svg           app icon
components/          shared components (client components stay small and leaf-level)
i18n/                next-intl: routing, navigation (locale-aware Link/router), request config
messages/            en.json, am.json, om.json — keys must be added to all three
proxy.ts             locale middleware (Next 16 name; redirects / to /en)
```

Rules that matter here:

- Server components by default; add `'use client'` only for interactivity.
- Use `Link`, `useRouter`, `usePathname` from `@/i18n/navigation`, never raw
  `next/link`, for internal navigation (so the locale is preserved).
- Every page calls `setRequestLocale(locale)`.
- No hardcoded user-facing strings; format numbers and dates with next-intl.
- Never store long-lived tokens in `localStorage`.

## Status

This is the shell: a localized landing page and locale switching. Auth, owner
dashboard, Super Admin approval, and reporting screens come next — see the
roadmap in CLAUDE.md.
