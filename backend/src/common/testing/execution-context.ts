import type { ExecutionContext } from '@nestjs/common';
import type { AuthUser } from '../auth.types.js';

/**
 * Test-only builders: a minimal Express-shaped request and an `ExecutionContext`
 * around a real (decorated) handler, so guard specs exercise the actual
 * `@Roles` / `@Public()` metadata instead of hand-rolled lookups.
 */

export type FakeRequest = {
  headers: Record<string, string | undefined>;
  user?: AuthUser;
  params?: Record<string, string>;
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
};

export function fakeRequest(overrides: Partial<FakeRequest> = {}): FakeRequest {
  return { headers: {}, params: {}, body: {}, query: {}, ...overrides };
}

export function fakeContext(
  handler: unknown,
  request: FakeRequest,
  target: unknown = class {},
): ExecutionContext {
  return {
    getHandler: () => handler as never,
    getClass: () => target as never,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => undefined,
    }),
    getType: () => 'http',
    getArgs: () => [],
    switchToRpc: () => undefined,
    switchToWs: () => undefined,
  } as unknown as ExecutionContext;
}
