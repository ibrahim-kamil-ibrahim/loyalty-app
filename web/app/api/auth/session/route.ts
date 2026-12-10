import { cookies } from 'next/headers';
import { REFRESH_COOKIE, refreshCookieOptions } from '@/lib/auth/cookie';

/**
 * POST /api/auth/session { refreshToken }
 *
 * Parks the refresh token in an httpOnly cookie so it is never readable by
 * JavaScript (the access token stays in memory on the client).
 */
export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { refreshToken?: unknown } | null;

  if (!body || typeof body.refreshToken !== 'string' || body.refreshToken.length < 20) {
    return Response.json({ error: 'INVALID_BODY' }, { status: 400 });
  }

  const jar = await cookies();
  jar.set(REFRESH_COOKIE, body.refreshToken, refreshCookieOptions());
  return Response.json({ ok: true });
}
