# PR Draft — Refresh-token revocation on logout, session Origin checks, web/nginx security headers

**Status:** Draft plan for separate clean PR(s) based on `57498ec`. Keep separate from local translation WIP and from the ledger soft-delete PR if reviewers prefer.

## Scope

1. Backend logout/revocation
2. Web `/api/auth/session` and logout route hardening
3. Next.js headers (`poweredByHeader: false`, CSP/HSTS/frame/referrer) and nginx headers for web portal

## Current gaps found

- `web/app/api/auth/logout/route.ts` only deletes the refresh cookie; no backend call revokes the refresh token. Comment admits server-side revocation comes later.
- `backend/src/auth/auth.service.ts` `refresh()` revokes the presented token on rotation, but there is no `POST /api/v1/auth/logout` or `revoke` method/route in `backend/src/auth/auth.controller.ts` / `auth.service.ts`.
- Refresh token lifetime: `JWT_REFRESH_TTL` default 30 days; web cookie `maxAge` 30 days (`web/lib/auth/cookie.ts`). Stolen token remains valid until expiry unless revoked.
- `web/app/api/auth/session/route.ts` accepts arbitrary `{ refreshToken, portal }` from request body and stores it in an `httpOnly` cookie with no Origin/CSRF validation; `portal` can select cookie name.
- `web/proxy.ts` only sets up next-intl routing; no auth middleware. Portal page gating relies on client `RequireAuth` + API bearer tokens.
- `/en` web response contains no CSP/X-Frame-Options/Referrer-Policy/HSTS and exposes `x-powered-by: Next.js`; API already has Helmet headers.

## 1. Backend refresh-token revocation

Files:
- `backend/src/auth/auth.controller.ts`
- `backend/src/auth/auth.service.ts`
- `backend/src/auth/auth.service.spec.ts` / e2e tests
- optionally `backend/src/common/guards/jwt-auth.guard.ts` unchanged (logout is `@Public()` taking refresh token, or authenticated requiring bearer + refresh token body/header)

Proposed API:
- `POST /api/v1/auth/logout` with JSON `{ refreshToken: string }` (rate-limited e.g. `@Throttle({ default: { limit: 30, ttl: 60_000 } })`, `@Public()` or bearer-authenticated; must not leak whether token existed).
- Service method `logout(rawRefreshToken: string): Promise<void>`:
  - hash token via `TokenService.hashToken`
  - `refreshToken.updateMany({ where: { tokenHash, revokedAt: null }, data: { revokedAt: new Date() } })`
  - optionally revoke all active tokens for the user if `allSessions: true` body option (only after bearer auth and verifying token belongs to caller; keep simple first: revoke presented token)
  - return 204/200 idempotently even for unknown token (avoid token oracle), but audit `auth.logout` for valid revocation.
- Refresh-token reuse detection (recommended in same PR):
  - when `refresh()` sees a token whose `revokedAt` is non-null (reuse of already-rotated token), revoke all refresh tokens for that user (family compromise response) and return 401.
  - ensure rotation + new token issuance occurs in a Prisma transaction to avoid races on concurrent refresh.
- Tests:
  - logout revokes token; subsequent `/auth/refresh` with same token returns 401
  - logout with unknown/already revoked token is idempotent and same response
  - refresh after rotation rejects old token; reuse detection revokes active tokens (if implemented)
  - audit log action recorded without raw token.

## 2. Web auth routes hardening

Files:
- `web/app/api/auth/logout/route.ts`
- `web/app/api/auth/session/route.ts`
- `web/lib/api/auth.ts`
- `web/lib/auth/cookie.ts`
- maybe `web/components/auth/require-auth.tsx` / `web/lib/auth/auth-provider.tsx`

Changes:
- `POST /api/auth/logout?portal=admin|owner`:
  - read the relevant refresh cookie, call backend `POST /api/v1/auth/logout` with `{ refreshToken }` using `SERVER_API_URL` (`API_URL ?? NEXT_PUBLIC_API_URL ?? http://localhost:3001`) and `x-forwarded-proto: https` (existing pattern in refresh route);
  - always clear cookie in `finally` and return `{ ok: true }` even if backend revoke fails? Return 502/503 with cookie still cleared but log; client must clear memory access token regardless. Prefer clear cookie, log error, return 200 idempotent (avoid user stuck logged in), or return non-200 so monitoring notices; document decision.
  - update `web/lib/api/auth.ts` `logout()` to call route and clear token; ensure it uses same portal selection logic.
- `POST /api/auth/session`:
  - validate `Origin`/`Referer` matches configured app origin (e.g., `new URL(request.url).origin` and `ALLOWED_ORIGINS`/`DOMAIN` env) before setting cookie; reject cross-origin with 403.
  - validate `refreshToken` shape/length (backend-issued tokens ~43+ chars base64url) and expected portal; optionally instead of accepting refresh token from client body, move login session bootstrap to a server-side route that receives credentials or exchanges directly? Keep minimal PR: add Origin check + strict content-type + no-store + rate limit.
  - CSRF defense-in-depth: use `sameSite: 'strict'` for portal cookies if UX allows, or double-submit CSRF token/Origin checks on all state-changing route handlers (`logout`/`session`). Keep `httpOnly`, `secure` in production, path `/` or portal-specific paths.
  - add `Cache-Control: no-store` and may set per-portal cookie path? Existing path `/` shared; ensure admin/owner/logout clear all as currently.
- Add backend CORS note: browser calls to `/api/v1` use bearer token (not cookie), CORS whitelist already strict; server route handlers call backend internally; Origin checks protect web route handlers.

## 3. Next.js + nginx security headers

Files:
- `web/next.config.ts`: add `poweredByHeader: false` and `async headers()` returning site-wide headers (or nginx location headers if Next may override). Suggested baseline:
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (ensure only on HTTPS; nginx adds for HTTPS so safe)
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY` or `SAMEORIGIN` (match API `SAMEORIGIN`; if Next pages embedded nowhere use DENY)
  - `Referrer-Policy: strict-origin-when-cross-origin` or `no-referrer` (align with API)
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()` (QR scanner is mobile app; web doesn't need camera unless owner upload uses file picker, check before restricting)
  - Content-Security-Policy tailored to Next.js: `default-src 'self'; script-src 'self' 'unsafe-inline' ...` — Next.js/Turbopack inline scripts may require nonces; do not deploy a broken CSP. Start with report-only CSP in staging, then enforce after verifying pages, fonts/images/connect-src (`https://loyalty.oneco.solutions` / API origin, data: images, blob: uploads). If strict nonce setup is too large for first PR, ship other headers + `poweredByHeader:false` first and CSP in follow-up with staging validation.
- Nginx live site `/etc/nginx/sites-available/loyalty` (and repo template `deploy/nginx/templates/app.conf.template` if applicable):
  - mirror headers at nginx level for static/error responses and `/api/auth/` + `/` locations; avoid duplicate conflicting headers with Next/Helmet (browser takes most restrictive; test).
  - ensure `server_tokens off;` if acceptable for fingerprint reduction (note current `server: nginx/1.24.0 (Ubuntu)` exposure).
  - do not restart unrelated nginx sites; run `nginx -t` before reload and schedule short reload.
- Add web API route headers for `/api/auth/*` (`Cache-Control: no-store`, `X-Content-Type-Options`, `Referrer-Policy`).
- Add a route/middleware server-side check for portals: e.g., in `proxy.ts` or new middleware, if pathname matches `/owner`/`/admin` (under locale), check presence of expected refresh cookie (`loyalty_owner_refresh` / `loyalty_admin_refresh`) and redirect to login when absent; treat as defense-in-depth layer only, keep API authorization authoritative.
- Tests/verification:
  - unit tests for session Origin rejection/allow and logout revocation call (mock fetch);
  - Playwright/curl checks: cross-origin POST `/api/auth/session` returns 403; same-origin works; logout clears cookie and backend refresh with old token returns 401; response headers include HSTS/nosniff/frame/referrer and no `X-Powered-By`; portal URL without cookie redirects; existing login/logout flows in en/am/om/so pass.

## Rollout / Rollback

- Deploy backend first (adds idempotent logout endpoint + reuse handling), then web routes/headers. New logout calls old backend? Must deploy backend before web so logout revocation works; if web deployed first, fallback clear cookie still works but no revocation.
- Migration: none for logout (refresh_tokens already has `revoked_at`). If adding family/session IDs, add nullable column migration with backup first.
- Rollback: revert web headers/route validation if CSP/header breaks UI; backend logout endpoint additive and safe to keep. Keep existing refresh cookie behavior until verified on staging/pilot.

## Acceptance criteria

- Logging out invalidates the refresh token server-side; replaying the old token fails with 401.
- `/api/auth/session` rejects cross-origin/session-fixation attempts and is `no-store`; cookie flags remain `httpOnly`, `secure` in production, appropriate SameSite.
- Web responses no longer expose `X-Powered-By` and include agreed security headers; CSP verified in staging before enforce.
- No change to `/api/v1` CORS whitelist behavior or unrelated sites on the VPS.
