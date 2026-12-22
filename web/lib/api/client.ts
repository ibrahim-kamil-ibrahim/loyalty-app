import createClient from 'openapi-fetch';
import type { paths } from './schema';

/** Backend origin. Override with NEXT_PUBLIC_API_URL in production. */
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

// The access token lives in memory only (CLAUDE.md §Web conventions); the
// refresh token is an httpOnly cookie managed by app/api/auth/*.
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

/** Typed client generated from the Swagger spec. */
export const backend = createClient<paths>({ baseUrl: API_URL });

backend.use({
  onRequest({ request }) {
    if (accessToken) request.headers.set('Authorization', `Bearer ${accessToken}`);
    return request;
  },
});

/** Normalized failure: HTTP status + the backend's stable machine code. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Builds an ApiError from a raw fetch Response (for multipart/CSV calls). */
export async function errorFromResponse(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as {
    code?: string;
    message?: string;
  } | null;

  return new ApiError(
    response.status,
    body?.code ?? `HTTP_${response.status}`,
    body?.message ?? `Request failed with ${response.status}.`,
  );
}

/** Throw on non-2xx, otherwise return the (typed) payload. */
export function unwrap<T>(result: {
  data?: unknown;
  error?: unknown;
  response: Response;
}): T {
  if (!result.response.ok) {
    const body = result.error as { code?: string; message?: string } | undefined;
    throw new ApiError(
      result.response.status,
      body?.code ?? `HTTP_${result.response.status}`,
      body?.message ?? `Request failed with ${result.response.status}.`,
    );
  }
  return result.data as T;
}

let refreshing: Promise<boolean> | null = null;

function currentPortal(): 'admin' | 'owner' | null {
  if (typeof window === 'undefined') return null;
  const segments = window.location.pathname.split('/');
  if (segments.includes('owner')) return 'owner';
  if (segments.includes('admin')) return 'admin';
  return null;
}

/**
 * Exchanges the httpOnly refresh cookie for a new access token (the Next route
 * handler talks to the backend and rotates the cookie). Deduplicated so a page
 * with several parallel requests refreshes once.
 */
export function refreshSession(portal?: 'admin' | 'owner' | null): Promise<boolean> {
  const target = portal ?? currentPortal();
  const query = target ? `?portal=${target}` : '';
  refreshing ??= fetch(`/api/auth/refresh${query}`, { method: 'POST' })
    .then(async (response) => {
      if (!response.ok) {
        setAccessToken(null);
        return false;
      }
      const body = (await response.json()) as { accessToken?: string };
      if (!body.accessToken) return false;
      setAccessToken(body.accessToken);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });

  return refreshing;
}

/** Runs `operation`, refreshing the session once and retrying on a 401. */
export async function withReauth<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && (await refreshSession())) {
      return operation();
    }
    throw error;
  }
}
