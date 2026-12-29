import { createHash } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import { expectApiError } from '../common/testing/expect-api-error.js';
import {
  MAX_OTP_ATTEMPTS,
  OTP_REQUESTS_PER_WINDOW,
  OtpService,
  REDEEM_OTP_COOLDOWN_MS,
  REDEEM_OTP_HOURLY_CAP,
} from './otp.service.js';
import type { SmsProvider } from './sms/sms.provider.js';

const userFindUnique = vi.fn();
const otpCodeCreate = vi.fn();
const otpCodeFindFirst = vi.fn();
const otpCodeUpdate = vi.fn();
const otpCodeUpdateMany = vi.fn();
const otpCodeCount = vi.fn();
const smsSend = vi.fn();

const service = new OtpService(
  {
    user: { findUnique: userFindUnique },
    otpCode: {
      create: otpCodeCreate,
      findFirst: otpCodeFindFirst,
      update: otpCodeUpdate,
      updateMany: otpCodeUpdateMany,
      count: otpCodeCount,
    },
  } as unknown as PrismaService,
  { send: smsSend } as unknown as SmsProvider,
  { get: () => undefined } as unknown as ConfigService,
);

const phone = '+251911123456';
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

function sentCode(): string {
  const message = smsSend.mock.calls[0]?.[1] as string;
  const match = /code is (\d{6})/.exec(message);
  if (!match) throw new Error(`no code in message: ${message}`);
  return match[1];
}

beforeEach(() => {
  for (const mock of [
    userFindUnique,
    otpCodeCreate,
    otpCodeFindFirst,
    otpCodeUpdate,
    otpCodeUpdateMany,
    otpCodeCount,
    smsSend,
  ]) {
    mock.mockReset();
  }
  otpCodeCount.mockResolvedValue(0);
  otpCodeUpdateMany.mockResolvedValue({ count: 1 });
  otpCodeUpdate.mockResolvedValue({ attempts: 1 });
});

describe('OtpService.request', () => {
  it('issues and sends LOGIN OTP for an unknown phone number to support signup without enumeration', async () => {
    userFindUnique.mockResolvedValue(null);
    otpCodeCreate.mockResolvedValue({});

    await expect(service.request(phone)).resolves.toBeUndefined();
    expect(otpCodeCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ phone, purpose: 'LOGIN' }),
    });
    expect(smsSend).toHaveBeenCalledWith(
      phone,
      expect.stringMatching(
        /^WAFA: Your verification code is \d{6}\. Valid for 5 minutes\. Do not share it\.$/,
      ),
    );
  });

  it('stays silent for a suspended account', async () => {
    userFindUnique.mockResolvedValue({ status: 'SUSPENDED' });

    await service.request(phone);

    expect(otpCodeCreate).not.toHaveBeenCalled();
    expect(smsSend).not.toHaveBeenCalled();
  });

  it('silently stops after too many recent requests for the same phone', async () => {
    userFindUnique.mockResolvedValue({ status: 'ACTIVE' });
    otpCodeCount.mockResolvedValue(OTP_REQUESTS_PER_WINDOW);

    await service.request(phone);

    expect(otpCodeCount).toHaveBeenCalledWith({
      where: { phone, purpose: 'LOGIN', createdAt: { gte: expect.any(Date) } },
    });
    expect(otpCodeCreate).not.toHaveBeenCalled();
    expect(smsSend).not.toHaveBeenCalled();
  });

  it('stores only a hash of the code and sends it by SMS', async () => {
    userFindUnique.mockResolvedValue({ status: 'ACTIVE' });
    otpCodeCreate.mockResolvedValue({});

    await service.request(phone);

    const created = otpCodeCreate.mock.calls[0][0].data as {
      phone: string;
      codeHash: string;
      expiresAt: Date;
    };
    const code = sentCode();

    expect(created.phone).toBe(phone);
    expect(created.codeHash).toBe(sha256(`${phone}:${code}`));
    expect(created.codeHash).not.toContain(code);
    expect(created.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(created.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 300_000);
    expect(smsSend).toHaveBeenCalledWith(phone, expect.stringContaining(code));
  });
});

describe('OtpService.verify', () => {
  const now = Date.now();

  function rowFor(code: string, expiresAt = new Date(now + 60_000)) {
    return {
      id: 'otp-1',
      phone,
      codeHash: sha256(`${phone}:${code}`),
      expiresAt,
      used: false,
      createdAt: new Date(now - 1_000),
    };
  }

  it('accepts the newest valid code and burns it', async () => {
    const code = '483921';
    otpCodeFindFirst.mockResolvedValue(rowFor(code));

    await expect(service.verify(phone, code)).resolves.toBeUndefined();
    expect(otpCodeUpdateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'otp-1', used: false },
      data: { used: true },
    });
    // Older outstanding codes for the same phone are invalidated too.
    expect(otpCodeUpdateMany).toHaveBeenNthCalledWith(2, {
      where: { phone, purpose: 'LOGIN', used: false },
      data: { used: true },
    });
  });

  it('counts a wrong guess and rejects without burning the code', async () => {
    otpCodeFindFirst.mockResolvedValue(rowFor('483921'));

    await expectApiError(() => service.verify(phone, '000000'), 422, 'OTP_INVALID');
    expect(otpCodeUpdate).toHaveBeenCalledWith({
      where: { id: 'otp-1' },
      data: { attempts: { increment: 1 } },
    });
    expect(otpCodeUpdateMany).not.toHaveBeenCalled();
  });

  it('burns the code after too many wrong guesses', async () => {
    otpCodeFindFirst.mockResolvedValue(rowFor('483921'));
    otpCodeUpdate.mockResolvedValue({ attempts: MAX_OTP_ATTEMPTS });

    await expectApiError(
      () => service.verify(phone, '000000'),
      422,
      'OTP_TOO_MANY_ATTEMPTS',
    );
    expect(otpCodeUpdateMany).toHaveBeenCalledWith({
      where: { phone, purpose: 'LOGIN', used: false },
      data: { used: true },
    });
  });

  it('rejects an expired code with 422 OTP_EXPIRED', async () => {
    otpCodeFindFirst.mockResolvedValue(rowFor('483921', new Date(now - 1_000)));

    await expectApiError(() => service.verify(phone, '483921'), 422, 'OTP_EXPIRED');
    expect(otpCodeUpdateMany).not.toHaveBeenCalled();
  });

  it('rejects when no outstanding code exists', async () => {
    otpCodeFindFirst.mockResolvedValue(null);

    await expectApiError(() => service.verify(phone, '483921'), 422, 'OTP_INVALID');
  });

  it('loses the race when the code was consumed concurrently', async () => {
    otpCodeFindFirst.mockResolvedValue(rowFor('483921'));
    otpCodeUpdateMany.mockResolvedValueOnce({ count: 0 });

    await expectApiError(() => service.verify(phone, '483921'), 422, 'OTP_INVALID');
    expect(otpCodeUpdateMany).toHaveBeenCalledTimes(1);
  });
});

describe('OtpService.requestRedeemOtp', () => {
  const redeemContext = {
    businessName: 'History Hotel',
    priceCoins: 25,
    serviceName: 'Standard Room Night',
  };

  it('enforces cooldown between redeem OTP requests', async () => {
    otpCodeFindFirst.mockResolvedValue({
      createdAt: new Date(Date.now() - (REDEEM_OTP_COOLDOWN_MS - 10_000)),
    });

    await expectApiError(() => service.requestRedeemOtp(phone, redeemContext), 429, 'OTP_COOLDOWN');
    expect(otpCodeCreate).not.toHaveBeenCalled();
  });

  it('enforces hourly cap on redeem OTP requests', async () => {
    otpCodeFindFirst.mockResolvedValue(null);
    otpCodeCount.mockResolvedValueOnce(REDEEM_OTP_HOURLY_CAP);

    await expectApiError(() => service.requestRedeemOtp(phone, redeemContext), 429, 'OTP_RATE_LIMITED');
  });

  it('stores REDEEM purpose code and sends the WAFA redeem SMS', async () => {
    otpCodeFindFirst.mockResolvedValue(null);
    otpCodeCount.mockResolvedValue(0);
    otpCodeCreate.mockResolvedValue({});

    await service.requestRedeemOtp(phone, redeemContext);

    expect(otpCodeCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({ phone, purpose: 'REDEEM' }),
    });
    expect(smsSend).toHaveBeenCalledWith(
      phone,
      expect.stringMatching(
        /^History Hotel: Code \d{6} redeems 25 coins for Standard Room Night\. Give it to staff only if you agree\. Valid 5 min\.$/,
      ),
    );
  });

  it('uses singular "1 coin" in the redeem SMS', async () => {
    otpCodeFindFirst.mockResolvedValue(null);
    otpCodeCount.mockResolvedValue(0);
    otpCodeCreate.mockResolvedValue({});

    await service.requestRedeemOtp(phone, { ...redeemContext, priceCoins: 1 });

    expect(smsSend).toHaveBeenCalledWith(
      phone,
      expect.stringContaining('redeems 1 coin for Standard Room Night'),
    );
  });
});
