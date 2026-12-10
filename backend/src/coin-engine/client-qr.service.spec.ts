import { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import { expectApiError } from '../common/testing/expect-api-error.js';
import { CLIENT_QR_TTL_SECONDS, ClientQrService } from './client-qr.service.js';
import type { AuthUser } from '../common/auth.types.js';

const config = {
  get: (key: string) => (key === 'CLIENT_QR_SECRET' ? 'test-qr-secret' : undefined),
  getOrThrow: (key: string) => {
    throw new Error(`unexpected getOrThrow(${key})`);
  },
} as unknown as ConfigService;

const jwt = new JwtService({});
const service = new ClientQrService(jwt, config);
const client: AuthUser = { sub: 'client-1', role: 'CLIENT', phone: '+251911000011' };

afterEach(() => {
  vi.useRealTimers();
});

describe('ClientQrService', () => {
  it('issues a signed token that resolves back to the client', () => {
    const { token, expiresIn, expiresAt } = service.issue(client);

    expect(expiresIn).toBe(CLIENT_QR_TTL_SECONDS);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(service.verify(token)).toEqual({ clientId: 'client-1' });
  });

  it('embeds no balance or role data', () => {
    const payload = jwt.decode(service.issue(client).token) as Record<string, unknown>;

    expect(Object.keys(payload).sort()).toEqual(expect.arrayContaining(['exp', 'iat', 'purpose', 'sub']));
    expect(payload).not.toHaveProperty('balance');
    expect(payload).not.toHaveProperty('role');
    expect(payload.phone).toBeUndefined();
  });

  it('cannot be reused after it expires (2 minutes)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T06:00:00.000Z'));

    const { token } = service.issue(client);
    expect(service.verify(token)).toEqual({ clientId: 'client-1' });

    vi.advanceTimersByTime((CLIENT_QR_TTL_SECONDS + 1) * 1_000);

    await expectApiError(() => service.verify(token), 401, 'CLIENT_TOKEN_EXPIRED');
  });

  it('rejects a token signed with another secret', async () => {
    const forged = jwt.sign({ purpose: 'client-qr' }, { secret: 'other-secret', subject: 'client-1' });

    await expectApiError(() => service.verify(forged), 401, 'CLIENT_TOKEN_INVALID');
  });

  it('rejects a valid JWT without the client-qr purpose (e.g. a staff access token)', async () => {
    const accessLike = jwt.sign({ role: 'STAFF' }, { secret: 'test-qr-secret', subject: 'staff-1' });

    await expectApiError(() => service.verify(accessLike), 401, 'CLIENT_TOKEN_INVALID');
  });

  it('rejects garbage', async () => {
    await expectApiError(() => service.verify('not.a.jwt'), 401, 'CLIENT_TOKEN_INVALID');
  });
});
