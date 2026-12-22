import { backend, setAccessToken, unwrap, withReauth } from './client';
import type { Me } from './types';

export type LoginResult = {
  accessToken: string;
  refreshToken: string;
  role: Me['role'];
};

/**
 * Email + password sign-in for the web portals (owner/admin). Mobile users use
 * the phone number instead. The refresh token is immediately parked in the
 * httpOnly cookie; the access token stays in memory.
 */
export async function login(email: string, password: string): Promise<LoginResult> {
  const response = await backend.POST('/api/v1/auth/login', { body: { email, password } });
  const data = unwrap<{
    accessToken: string;
    refreshToken: string;
    user: { role: Me['role'] };
  }>(response);

  const portal =
    data.user.role === 'SUPER_ADMIN'
      ? 'admin'
      : data.user.role === 'OWNER'
        ? 'owner'
        : undefined;

  const session = await fetch('/api/auth/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken: data.refreshToken, portal }),
  });
  if (!session.ok) throw new Error('Could not start a session.');

  setAccessToken(data.accessToken);
  return { accessToken: data.accessToken, refreshToken: data.refreshToken, role: data.user.role };
}

/** Clears the refresh cookie and the in-memory access token. */
export async function logout(): Promise<void> {
  const portal =
    typeof window !== 'undefined'
      ? window.location.pathname.split('/').includes('owner')
        ? 'owner'
        : window.location.pathname.split('/').includes('admin')
          ? 'admin'
          : null
      : null;
  const query = portal ? `?portal=${portal}` : '';
  await fetch(`/api/auth/logout${query}`, { method: 'POST' }).catch(() => undefined);
  setAccessToken(null);
}

/** GET /me for the signed-in user. */
export function getMe(): Promise<Me> {
  return withReauth(async () => unwrap<Me>(await backend.GET('/api/v1/me')));
}
