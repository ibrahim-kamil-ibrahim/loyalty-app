import { cookies } from 'next/headers';
import { REFRESH_COOKIE, refreshCookieOptions } from '@/lib/auth/cookie';

const SERVER_API_URL =
  process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

/**
 * POST /api/auth/refresh
 *
 * Reads the httpOnly refresh cookie, exchanges it with the backend (rotation:
 * the old token is revoked), stores the rotated token back in the cookie and
 * returns only the access token to the browser.
 */
export async function POST(): Promise<Response> {
  const jar = await cookies();
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;

  if (!refreshToken) {
    return Response.json({ error: 'NO_SESSION' }, { status: 401 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${SERVER_API_URL}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // The production API redirects plain HTTP to HTTPS; this internal call
        // comes from behind the TLS-terminating nginx, so identify it as such.
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    });
  } catch {
    return Response.json({ error: 'BACKEND_UNAVAILABLE' }, { status: 503 });
  }

  if (!upstream.ok) {
    jar.delete(REFRESH_COOKIE);
    return Response.json({ error: 'SESSION_EXPIRED' }, { status: 401 });
  }

  const data = (await upstream.json()) as { accessToken: string; refreshToken: string };
  jar.set(REFRESH_COOKIE, data.refreshToken, refreshCookieOptions());

  return Response.json({ accessToken: data.accessToken });
}
