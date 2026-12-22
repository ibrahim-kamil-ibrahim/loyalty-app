import { cookies } from 'next/headers';
import { REFRESH_COOKIE, refreshCookieName } from '@/lib/auth/cookie';

/** POST /api/auth/logout — drops the refresh cookie (server-side revocation comes later). */
export async function POST(request: Request): Promise<Response> {
  const portal = new URL(request.url).searchParams.get('portal');
  const jar = await cookies();
  if (portal === 'admin' || portal === 'owner') {
    jar.delete(refreshCookieName(portal));
  } else {
    jar.delete(REFRESH_COOKIE);
    jar.delete(refreshCookieName('admin'));
    jar.delete(refreshCookieName('owner'));
  }
  return Response.json({ ok: true });
}
