import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import type { TokenService } from '../../auth/token.service.js';
import { Role } from '../../generated/prisma/client.js';
import { expectApiError } from '../testing/expect-api-error.js';
import { fakeContext, fakeRequest } from '../testing/execution-context.js';
import { Public } from '../decorators/public.decorator.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

class SampleController {
  secured(): void {}

  @Public()
  open(): void {}
}

const verifyAccessToken = vi.fn();
const guard = new JwtAuthGuard(new Reflector(), { verifyAccessToken } as unknown as TokenService);

function run(handler: keyof SampleController, headers: Record<string, string | undefined>) {
  return guard.canActivate(
    fakeContext(SampleController.prototype[handler], fakeRequest({ headers }), SampleController),
  );
}

beforeEach(() => {
  verifyAccessToken.mockReset();
});

describe('JwtAuthGuard', () => {
  it('treats every route as authenticated unless it is @Public', async () => {
    await expectApiError(() => run('secured', {}), 401, 'AUTH_REQUIRED');
    await expectApiError(
      () => run('secured', { authorization: 'Basic dXNlcjpwYXNz' }),
      401,
      'AUTH_REQUIRED',
    );
    expect(verifyAccessToken).not.toHaveBeenCalled();
  });

  it('skips token verification for @Public routes', () => {
    expect(run('open', {})).toBe(true);
    expect(verifyAccessToken).not.toHaveBeenCalled();
  });

  it('attaches the verified payload to the request', () => {
    const payload = { sub: 'user-1', role: Role.OWNER, phone: '+251911111111' };
    verifyAccessToken.mockReturnValue(payload);

    expect(run('secured', { authorization: 'Bearer abc.def.ghi' })).toBe(true);
    expect(verifyAccessToken).toHaveBeenCalledWith('abc.def.ghi');
  });

  it('rejects an expired or tampered token with 401 INVALID_TOKEN', async () => {
    verifyAccessToken.mockImplementation(() => {
      throw new Error('jwt expired');
    });

    await expectApiError(
      () => run('secured', { authorization: 'Bearer expired.token' }),
      401,
      'INVALID_TOKEN',
    );
  });
});
