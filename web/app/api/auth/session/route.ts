import { cookies } from 'next/headers';
import { refreshCookieName, refreshCookieOptions } from '@/lib/auth/cookie';

/**
 * POST /api/auth/session { refreshToken, portal? }
 *
 * Parks the refresh token in an httpOnly cookie so it is never readable by
 * JavaScript (the access token stays in memory on the client).
 */
export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    refreshToken?: unknown;
    portal?: unknown;
  } | null;

  if (!body || typeof body.refreshToken !== 'string' || body.refreshToken.length < 20) {
    return Response.json({ error: 'INVALID_BODY' }, { status: 400 });
  }

  const portal = body.portal === 'admin' || body.portal === 'owner' ? body.portal : null;
  const jar = await cookies();
  jar.set(refreshCookieName(portal), body.refreshToken, refreshCookieOptions());
  return Response.json({ ok: true });
}
