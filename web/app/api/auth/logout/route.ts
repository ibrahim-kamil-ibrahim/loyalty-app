import { cookies } from 'next/headers';
import { REFRESH_COOKIE } from '@/lib/auth/cookie';

/** POST /api/auth/logout — drops the refresh cookie (server-side revocation comes later). */
export async function POST(): Promise<Response> {
  const jar = await cookies();
  jar.delete(REFRESH_COOKIE);
  return Response.json({ ok: true });
}
