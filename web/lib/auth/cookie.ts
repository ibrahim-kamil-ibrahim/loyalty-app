/** Name and options of the httpOnly cookie that carries the refresh token. */
export const REFRESH_COOKIE = 'loyalty_refresh';

export function refreshCookieName(portal?: string | null): string {
  if (portal === 'admin') return 'loyalty_admin_refresh';
  if (portal === 'owner') return 'loyalty_owner_refresh';
  return REFRESH_COOKIE;
}

export function refreshCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 30, // 30 days, mirrors JWT_REFRESH_TTL
  };
}
