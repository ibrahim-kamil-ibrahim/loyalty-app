import 'reflect-metadata';
import { hash, verify } from '@node-rs/argon2';
import { Role } from '../generated/prisma/client.js';
import type { AuditService } from '../audit/audit.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { expectApiError } from '../common/testing/expect-api-error.js';
import { AuthService } from './auth.service.js';
import type { OtpService } from './otp.service.js';
import type { TokenService } from './token.service.js';

const userCreate = vi.fn();
const userUpdate = vi.fn();
const userFindUnique = vi.fn();
const userFindFirst = vi.fn();
const refreshTokenCreate = vi.fn();
const refreshTokenFindUnique = vi.fn();
const refreshTokenUpdate = vi.fn();
const otpRequest = vi.fn();
const otpVerify = vi.fn();
const issueTokens = vi.fn();
const hashToken = vi.fn();
const auditRecord = vi.fn();
const coinWalletFindMany = vi.fn();
const notificationCreate = vi.fn();

const service = new AuthService(
  {
    user: {
      create: userCreate,
      update: userUpdate,
      findUnique: userFindUnique,
      findFirst: userFindFirst,
    },
    refreshToken: {
      create: refreshTokenCreate,
      findUnique: refreshTokenFindUnique,
      update: refreshTokenUpdate,
    },
    coinWallet: { findMany: coinWalletFindMany },
    notification: { create: notificationCreate },
  } as unknown as PrismaService,
  { request: otpRequest, verify: otpVerify } as unknown as OtpService,
  { issueTokens, hashToken } as unknown as TokenService,
  { record: auditRecord } as unknown as AuditService,
);

const PASSWORD = 'CorrectHorse9!';
let passwordHash: string;

const baseUser = {
  id: 'user-1',
  phone: '+251911123456',
  email: 'owner@historyhotel.et',
  fullName: 'Ibrahim Kamil' as string | null,
  bio: null as string | null,
  avatarUrl: null as string | null,
  role: Role.OWNER,
  status: 'ACTIVE' as const,
  language: 'EN' as const,
  phoneVerifiedAt: new Date('2026-01-01T00:00:00.000Z') as Date | null,
  claimedAt: new Date('2026-01-01T00:00:00.000Z') as Date | null,
  createdByBusinessId: null as string | null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  passwordHash: '' as string | null,
};

const pair = {
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  expiresIn: 900,
};

beforeAll(async () => {
  passwordHash = await hash(PASSWORD);
});

beforeEach(() => {
  for (const mock of [
    userCreate,
    userUpdate,
    userFindUnique,
    userFindFirst,
    refreshTokenCreate,
    refreshTokenFindUnique,
    refreshTokenUpdate,
    otpRequest,
    otpVerify,
    issueTokens,
    hashToken,
    auditRecord,
    coinWalletFindMany,
    notificationCreate,
  ]) {
    mock.mockReset();
  }
  coinWalletFindMany.mockResolvedValue([]);
  issueTokens.mockResolvedValue(pair);
});

describe('AuthService.registerClient', () => {
  it('always creates a CLIENT with a hashed password, whatever the caller sends', async () => {
    userCreate.mockResolvedValue({
      ...baseUser,
      role: Role.CLIENT,
      fullName: 'Selam Tesfaye',
    });

    const result = await service.registerClient({
      fullName: 'Selam Tesfaye',
      phone: '+251911123456',
      password: '123456',
      language: 'OM',
      acceptedTerms: true,
    });

    expect(userCreate).toHaveBeenCalledWith({
      data: {
        phone: '+251911123456',
        fullName: 'Selam Tesfaye',
        email: null,
        language: 'OM',
        role: 'CLIENT',
        status: 'ACTIVE',
        passwordHash: expect.stringMatching(/^\$argon2id\$/),
        consentedAt: expect.any(Date),
        consentVersion: expect.any(String),
      },
    });
    const storedHash = userCreate.mock.calls[0][0].data.passwordHash as string;
    expect(storedHash).not.toContain('123456');
    await expect(verify(storedHash, '123456')).resolves.toBe(true);
    expect(result).toMatchObject({
      id: 'user-1',
      role: Role.CLIENT,
      phone: '+251911123456',
      fullName: 'Selam Tesfaye',
      createdAt: '2026-01-01T00:00:00.000Z',
    });
    expect(result).not.toHaveProperty('passwordHash');
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user.registered', entity: 'user' }),
    );
  });

  it('answers 409 when the phone is already registered', async () => {
    userCreate.mockRejectedValue({ code: 'P2002' });

    await expectApiError(
      () =>
        service.registerClient({
          fullName: 'Selam Tesfaye',
          phone: '+251911123456',
          password: '123456',
          acceptedTerms: true,
        }),
      409,
      'PHONE_ALREADY_REGISTERED',
    );
  });

  it('re-throws unexpected database errors', async () => {
    userCreate.mockRejectedValue(new Error('connection reset'));

    await expect(
      service.registerClient({
        fullName: 'Selam Tesfaye',
        phone: '+251911123456',
        password: '123456',
        acceptedTerms: true,
      }),
    ).rejects.toThrow('connection reset');
  });
});

describe('AuthService.login (password)', () => {
  it('issues tokens for a correct email password', async () => {
    userFindFirst.mockResolvedValue({ ...baseUser, passwordHash });

    const result = await service.login({ email: baseUser.email!, password: PASSWORD });

    expect(userFindFirst).toHaveBeenCalledWith({ where: { email: baseUser.email } });
    expect(result).toMatchObject({
      accessToken: 'access-token',
      refreshToken: 'refresh-token',
      expiresIn: 900,
      tokenType: 'Bearer',
    });
    expect(result.user).toMatchObject({ id: 'user-1', role: Role.OWNER });
    expect(issueTokens).toHaveBeenCalledWith({
      sub: 'user-1',
      role: Role.OWNER,
      phone: baseUser.phone,
    });
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.login', metadata: { method: 'password', role: Role.OWNER } }),
    );
  });

  it('issues tokens for a staff phone and password', async () => {
    userFindFirst.mockResolvedValue({
      ...baseUser,
      role: Role.STAFF,
      email: 'staff@historyhotel.et',
      passwordHash,
    });

    const result = await service.login({ phone: baseUser.phone, password: PASSWORD });

    expect(userFindFirst).toHaveBeenCalledWith({ where: { phone: baseUser.phone } });
    expect(result.user).toMatchObject({ role: Role.STAFF });
    expect(issueTokens).toHaveBeenCalledWith(
      expect.objectContaining({ role: Role.STAFF }),
    );
  });

  it('rejects a wrong password with 401 INVALID_CREDENTIALS', async () => {
    userFindFirst.mockResolvedValue({ ...baseUser, passwordHash });

    await expectApiError(
      () => service.login({ email: baseUser.email!, password: 'wrong-password' }),
      401,
      'INVALID_CREDENTIALS',
    );
    expect(issueTokens).not.toHaveBeenCalled();
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.login_failed',
        metadata: { method: 'password', reason: 'INVALID_CREDENTIALS' },
      }),
    );
  });

  it('answers 401 for an unknown phone (same code, no enumeration)', async () => {
    userFindFirst.mockResolvedValue(null);

    await expectApiError(
      () => service.login({ phone: '+251911000099', password: PASSWORD }),
      401,
      'INVALID_CREDENTIALS',
    );
  });

  it('answers 401 for an unknown email (same code, no enumeration)', async () => {
    userFindFirst.mockResolvedValue(null);

    await expectApiError(
      () => service.login({ email: 'nobody@example.com', password: PASSWORD }),
      401,
      'INVALID_CREDENTIALS',
    );
  });

  it('rejects an account with no password stored', async () => {
    userFindFirst.mockResolvedValue({ ...baseUser, role: Role.CLIENT, passwordHash: null });

    await expectApiError(
      () => service.login({ phone: baseUser.phone, password: PASSWORD }),
      401,
      'INVALID_CREDENTIALS',
    );
  });

  it('rejects a suspended owner with 403 ACCOUNT_SUSPENDED', async () => {
    userFindFirst.mockResolvedValue({ ...baseUser, status: 'SUSPENDED', passwordHash });

    await expectApiError(
      () => service.login({ email: baseUser.email!, password: PASSWORD }),
      403,
      'ACCOUNT_SUSPENDED',
    );
    expect(issueTokens).not.toHaveBeenCalled();
  });
});

describe('AuthService.refresh', () => {
  const stored = {
    id: 'refresh-1',
    userId: 'user-1',
    tokenHash: 'hash',
    revokedAt: null as Date | null,
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
  };

  it('rotates a valid refresh token', async () => {
    hashToken.mockReturnValue('hash');
    refreshTokenFindUnique.mockResolvedValue(stored);
    userFindUnique.mockResolvedValue({ ...baseUser, passwordHash });

    const result = await service.refresh('raw-refresh-token');

    expect(hashToken).toHaveBeenCalledWith('raw-refresh-token');
    expect(refreshTokenUpdate).toHaveBeenCalledWith({
      where: { id: 'refresh-1' },
      data: { revokedAt: expect.any(Date) },
    });
    expect(issueTokens).toHaveBeenCalledTimes(1);
    expect(result.refreshToken).toBe('refresh-token');
  });

  it('rejects an already-rotated token (replay)', async () => {
    hashToken.mockReturnValue('hash');
    refreshTokenFindUnique.mockResolvedValue({ ...stored, revokedAt: new Date() });

    await expectApiError(() => service.refresh('raw-refresh-token'), 401, 'INVALID_REFRESH_TOKEN');
    expect(refreshTokenUpdate).not.toHaveBeenCalled();
    expect(issueTokens).not.toHaveBeenCalled();
  });

  it('rejects an expired token', async () => {
    hashToken.mockReturnValue('hash');
    refreshTokenFindUnique.mockResolvedValue({
      ...stored,
      expiresAt: new Date('2020-01-01T00:00:00.000Z'),
    });

    await expectApiError(() => service.refresh('raw-refresh-token'), 401, 'INVALID_REFRESH_TOKEN');
  });

  it('rejects an unknown token', async () => {
    hashToken.mockReturnValue('unknown-hash');
    refreshTokenFindUnique.mockResolvedValue(null);

    await expectApiError(() => service.refresh('raw-refresh-token'), 401, 'INVALID_REFRESH_TOKEN');
  });

  it('refuses to refresh for a suspended account', async () => {
    hashToken.mockReturnValue('hash');
    refreshTokenFindUnique.mockResolvedValue(stored);
    userFindUnique.mockResolvedValue({ ...baseUser, status: 'SUSPENDED' });

    await expectApiError(() => service.refresh('raw-refresh-token'), 401, 'INVALID_REFRESH_TOKEN');
    expect(issueTokens).not.toHaveBeenCalled();
  });
});

describe('AuthService.verifyOtp', () => {
  it('returns a token pair once the code is verified', async () => {
    otpVerify.mockResolvedValue(undefined);
    userFindUnique.mockResolvedValue({ ...baseUser, role: Role.STAFF, passwordHash: null });

    const result = await service.verifyOtp(baseUser.phone, '123456');

    expect(otpVerify).toHaveBeenCalledWith(baseUser.phone, '123456', 'LOGIN');
    expect(result).toMatchObject({ accessToken: 'access-token', tokenType: 'Bearer' });
    expect(result.user).toMatchObject({ role: Role.STAFF });
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.login',
        metadata: { method: 'otp', role: Role.STAFF },
      }),
    );
  });

  it('creates a CLIENT with null fullName when verifying OTP for a new phone with acceptedTerms', async () => {
    otpVerify.mockResolvedValue(undefined);
    userFindUnique.mockResolvedValue(null);
    userCreate.mockResolvedValue({
      ...baseUser,
      id: 'new-client-1',
      role: Role.CLIENT,
      fullName: null,
      passwordHash: null,
    });

    const result = await service.verifyOtp('+251911999888', '123456', true, 'AM');

    expect(userCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        phone: '+251911999888',
        fullName: null,
        passwordHash: null,
        role: 'CLIENT',
        status: 'ACTIVE',
        language: 'AM',
      }),
    });
    expect(result.user.fullName).toBeNull();
  });

  it('rejects new-user OTP verification without acceptedTerms', async () => {
    otpVerify.mockResolvedValue(undefined);
    userFindUnique.mockResolvedValue(null);

    await expectApiError(
      () => service.verifyOtp('+251911999888', '123456', false),
      422,
      'TERMS_REQUIRED',
    );
    expect(userCreate).not.toHaveBeenCalled();
  });

  it('claims an unclaimed CLIENT when acceptedTerms is true', async () => {
    otpVerify.mockResolvedValue(undefined);
    const unclaimed = {
      ...baseUser,
      id: 'unclaimed-1',
      role: Role.CLIENT,
      fullName: null,
      claimedAt: null,
      createdByBusinessId: 'biz-1',
    };
    userFindUnique.mockResolvedValue(unclaimed);
    userUpdate.mockResolvedValue({ ...unclaimed, claimedAt: new Date() });

    await service.verifyOtp(unclaimed.phone, '123456', true);

    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'unclaimed-1' },
      data: expect.objectContaining({
        claimedAt: expect.any(Date),
        phoneVerifiedAt: expect.any(Date),
        consentedAt: expect.any(Date),
      }),
    });
    expect(auditRecord).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'user.claimed', entityId: 'unclaimed-1' }),
    );
  });

  it('propagates an OTP failure and never issues tokens', async () => {
    otpVerify.mockRejectedValue(new Error('OTP_INVALID'));

    await expect(service.verifyOtp(baseUser.phone, '000000')).rejects.toThrow('OTP_INVALID');
    expect(issueTokens).not.toHaveBeenCalled();
  });

  it('refuses to sign in a deleted or suspended account', async () => {
    otpVerify.mockResolvedValue(undefined);
    userFindUnique.mockResolvedValue({ ...baseUser, status: 'SUSPENDED' });

    await expectApiError(
      () => service.verifyOtp(baseUser.phone, '123456'),
      403,
      'ACCOUNT_UNAVAILABLE',
    );
    expect(issueTokens).not.toHaveBeenCalled();
  });
});

describe('AuthService.me', () => {
  it('returns the profile plus owned businesses and staff binding', async () => {
    userFindUnique.mockResolvedValue({
      ...baseUser,
      ownedBusinesses: [{ id: 'business-a', name: 'History Hotel', status: 'ACTIVE' }],
      staffProfiles: [{ businessId: 'business-a', status: 'ACTIVE' }],
    });

    const result = await service.me('user-1');

    expect(result).toMatchObject({
      id: 'user-1',
      staffBusinessId: 'business-a',
      ownedBusinesses: [{ id: 'business-a', name: 'History Hotel', status: 'ACTIVE' }],
    });
    expect(result).not.toHaveProperty('passwordHash');
  });

  it('answers 404 for an unknown user', async () => {
    userFindUnique.mockResolvedValue(null);

    await expectApiError(() => service.me('missing'), 404, 'USER_NOT_FOUND');
  });
});
