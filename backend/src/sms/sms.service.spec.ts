import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  SmsService,
  isGeezSuccess,
  isValidEthiopianPhone,
  normalizePhone,
  splitMessage,
} from './sms.service.js';

const TOKEN = 'test-token-do-not-log';

function makeService(overrides: Record<string, string | undefined> = {}): SmsService {
  const env: Record<string, string | undefined> = {
    SMS_ENABLED: 'true',
    GEEZSMS_TOKEN: TOKEN,
    GEEZSMS_SENDER: 'OneCo',
    GEEZSMS_SHORTCODE_ID: '1525',
    ...overrides,
  };

  return new SmsService(
    {} as unknown as PrismaService,
    { get: (key: string) => env[key] } as unknown as ConfigService,
    { allowInTests: true },
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(jsonResponse({ error: false })));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('normalizePhone', () => {
  it.each([
    ['+251 911 000 011', '251911000011'],
    ['0912345678', '251912345678'],
    ['0911-000-011', '251911000011'],
    ['251912345678', '251912345678'],
    ['  +251 (0) 911 000 011 ', '251911000011'],
    ['++251 911 000 011', '251911000011'],
    ['+251970000000', '251970000000'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it('returns an empty string for empty input', () => {
    expect(normalizePhone('')).toBe('');
  });
});

describe('isValidEthiopianPhone', () => {
  it.each(['251911000011', '251912345678', '251980030903'])('accepts %s', (phone) => {
    expect(isValidEthiopianPhone(phone)).toBe(true);
  });

  it.each([
    '251900000000', // 0900000000
    '251700000000',
    '251970000000', // 09700000000 after normalization
    '251000000000', // 0000000000
    '251999999999',
    '09700000000',
    '0912345678', // local format was not normalized
    '25191100001', // too short
  ])('rejects %s', (phone) => {
    expect(isValidEthiopianPhone(phone)).toBe(false);
  });
});

describe('splitMessage', () => {
  it('keeps a 160-character message in one part', () => {
    expect(splitMessage('a'.repeat(160))).toEqual(['a'.repeat(160)]);
  });

  it('splits longer text into 153-character chunks', () => {
    const chunks = splitMessage('a'.repeat(161));
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(153);
    expect(chunks[1]).toHaveLength(8);
  });

  it('counts Unicode (Amharic) by 70 chars / 67 per part', () => {
    const amharic70 = 'አ'.repeat(70);
    expect(splitMessage(amharic70)).toEqual([amharic70]);

    const amharic71 = 'አ'.repeat(71);
    const chunks = splitMessage(amharic71);
    expect(chunks).toHaveLength(2);
    expect(Array.from(chunks[0])).toHaveLength(67);
    expect(Array.from(chunks[1])).toHaveLength(4);
  });
});

describe('isGeezSuccess', () => {
  it.each([
    [{ error: false }, true],
    [{ error: false, msg: 'Sent' }, true],
    [{ data: { error: false } }, true],
    [{ error: true, msg: 'Invalid sender' }, false],
    [{ data: { error: true, msg: 'Invalid sender' } }, false],
    [{ message: 'The phone number format is invalid.' }, false],
    [null, false],
    ['ok', false],
  ])('%j -> %s', (body, expected) => {
    expect(isGeezSuccess(body)).toBe(expected);
  });
});

describe('SmsService.sendSMS', () => {
  it('skips safely when SMS_ENABLED is not true', async () => {
    const result = await makeService({ SMS_ENABLED: 'false' }).sendSMS(
      '+251911000011',
      'hello',
    );

    expect(result).toMatchObject({ status: 'skipped', chunks: 0, reason: 'disabled' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips safely when the token or sender is missing', async () => {
    await expect(
      makeService({ GEEZSMS_TOKEN: '' }).sendSMS('+251911000011', 'hello'),
    ).resolves.toMatchObject({ status: 'skipped', reason: 'missing-token' });

    await expect(
      makeService({ GEEZSMS_SENDER: '' }).sendSMS('+251911000011', 'hello'),
    ).resolves.toMatchObject({ status: 'skipped', reason: 'missing-sender' });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses to send from a test runtime unless explicitly allowed', async () => {
    const env = {
      SMS_ENABLED: 'true',
      GEEZSMS_TOKEN: TOKEN,
      GEEZSMS_SENDER: 'OneCo',
    };
    const service = new SmsService(
      {} as unknown as PrismaService,
      { get: (key: string) => env[key as keyof typeof env] } as unknown as ConfigService,
    );

    await expect(service.sendSMS('+251911000011', 'hello')).resolves.toMatchObject({
      status: 'skipped',
      reason: 'test-environment',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects dummy or malformed numbers before calling the provider', async () => {
    const result = await makeService().sendSMS('0900000000', 'hello');

    expect(result).toMatchObject({ status: 'failed', chunks: 0 });
    expect(result.error).toContain('Invalid Ethiopian phone number');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a GET request with the documented query parameters', async () => {
    const result = await makeService().sendSMS('+251 911 000 011', 'hello');

    expect(result).toEqual({ status: 'sent', chunks: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('GET');
    const parsed = new URL(url);
    expect(`${parsed.origin}${parsed.pathname}`).toBe(
      'https://api.geezsms.com/api/v1/sms/send',
    );
    expect(parsed.searchParams.get('token')).toBe(TOKEN);
    expect(parsed.searchParams.get('phone')).toBe('251911000011');
    expect(parsed.searchParams.get('msg')).toBe('hello');
    expect(parsed.searchParams.get('sender')).toBe('OneCo');
    expect(parsed.searchParams.get('shortcode_id')).toBe('1525');
  });

  it('accepts a nested data.error === false success body', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ data: { error: false } })),
    );

    await expect(makeService().sendSMS('+251911000011', 'hello')).resolves.toEqual({
      status: 'sent',
      chunks: 1,
    });
  });

  it('reports a 422 provider rejection with its message', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        jsonResponse({ message: 'The phone number format is invalid.' }, 422),
      ),
    );

    const result = await makeService().sendSMS('+251911000011', 'hello');

    expect(result.status).toBe('failed');
    expect(result.error).toContain('HTTP 422');
    expect(result.error).toContain('The phone number format is invalid.');
  });

  it('reports a business error from a 200 response', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ data: { error: true, msg: 'Insufficient balance' } })),
    );

    const result = await makeService().sendSMS('+251911000011', 'hello');

    expect(result.status).toBe('failed');
    expect(result.error).toContain('Insufficient balance');
  });

  it('reports a network failure without throwing', async () => {
    fetchMock.mockRejectedValue(
      new TypeError('fetch failed', { cause: new Error('connect ECONNRESET') }),
    );

    const result = await makeService().sendSMS('+251911000011', 'hello');

    expect(result.status).toBe('failed');
    expect(result.error).toContain('GeezSMS request failed: fetch failed');
    expect(result.error).toContain('connect ECONNRESET');
  });

  it('splits long messages and sends each chunk sequentially', async () => {
    const message = 'a'.repeat(200);
    await makeService().sendSMS('+251911000011', message);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const messages = fetchMock.mock.calls.map(([url]) => {
      return new URL(url as string).searchParams.get('msg');
    });
    expect(messages[0]).toHaveLength(153);
    expect(messages[1]).toHaveLength(47);
    expect(messages.join('')).toBe(message);
  });

  it('never logs the token', async () => {
    const logSpy = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await makeService().sendSMS('+251911000011', 'hello');

    fetchMock.mockImplementation(() =>
      Promise.resolve(jsonResponse({ message: 'The phone number format is invalid.' }, 422)),
    );
    await makeService().sendSMS('+251911000011', 'hello');

    const output = [...logSpy.mock.calls, ...warnSpy.mock.calls]
      .flat()
      .map((value) => String(value))
      .join(' ');
    expect(output).not.toContain(TOKEN);
    expect(output).toContain('token=***');
    expect(output).not.toContain('msg=hello');
  });
});

describe('SmsService.notifyUsers', () => {
  it('looks up active users once and mirrors the event over SMS', async () => {
    const findMany = vi.fn().mockResolvedValue([
      { phone: '+251911000011' },
      { phone: '+251922000022' },
    ]);
    const env = {
      SMS_ENABLED: 'true',
      GEEZSMS_TOKEN: TOKEN,
      GEEZSMS_SENDER: 'OneCo',
    };
    const service = new SmsService(
      { user: { findMany } } as unknown as PrismaService,
      { get: (key: string) => env[key as keyof typeof env] } as unknown as ConfigService,
      { allowInTests: true },
    );

    await service.notifyUsers(['a', 'a', 'b'], {
      title: 'Coins earned',
      body: '+30 coins',
    });

    expect(findMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, status: 'ACTIVE' },
      select: { phone: true },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const messages = fetchMock.mock.calls.map(([url]) => {
      return new URL(url as string).searchParams.get('msg');
    });
    expect(messages).toEqual(['Coins earned: +30 coins', 'Coins earned: +30 coins']);
  });

  it('sends a custom text payload verbatim when provided', async () => {
    const findMany = vi.fn().mockResolvedValue([{ phone: '+251911000011' }]);
    const env = {
      SMS_ENABLED: 'true',
      GEEZSMS_TOKEN: TOKEN,
      GEEZSMS_SENDER: 'WAFA',
    };
    const service = new SmsService(
      { user: { findMany } } as unknown as PrismaService,
      { get: (key: string) => env[key as keyof typeof env] } as unknown as ConfigService,
      { allowInTests: true },
    );

    await service.notifyUsers(['a'], {
      text: 'History Hotel: A new bonus campaign is live.',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const message = new URL(fetchMock.mock.calls[0][0] as string).searchParams.get('msg');
    expect(message).toBe('History Hotel: A new bonus campaign is live.');
  });

  it('does nothing when the gateway is disabled', async () => {
    const findMany = vi.fn();
    const service = makeService({ SMS_ENABLED: 'false' });
    // Inject a prisma that must not be touched.
    Object.assign(service, { prisma: { user: { findMany } } });

    await service.notifyUsers(['a'], { title: 't', body: 'b' });

    expect(findMany).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
