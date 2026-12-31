import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_RECEIPT_SOURCES,
  isBlockedReceiptIp,
  ReceiptLinkVerifier,
  validateReceiptUrl,
  type ReceiptEvidence,
  type ReceiptFetchRequest,
  type ReceiptFetchResponse,
  type ReceiptPageParser,
  type ReceiptSourceConfig,
  type ReceiptVerifierLimits,
} from './receipt-link-verifier.js';

const SOURCE: ReceiptSourceConfig = {
  providerId: 'testbank',
  host: 'receipts.example.test',
  port: 443,
  enabled: true,
  allowedContentTypes: ['text/html'],
};

const EVIDENCE: ReceiptEvidence = {
  transactionRef: 'TESTREF12345',
  amountEtb: '500.00',
  transactionAt: new Date('2026-12-28T10:00:00.000Z'),
  payerName: 'Abebe Kebede',
  payerPhone: null,
  receiverName: 'History Hotel',
  receiverAccount: '1000123456789',
};

const parser: ReceiptPageParser = {
  providerId: 'testbank',
  parse: ({ body }) => (body.includes('marker') ? EVIDENCE : null),
};

const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];
const htmlResponse = (
  body = '<html>marker</html>',
  overrides: Partial<ReceiptFetchResponse> = {},
): ReceiptFetchResponse => ({
  status: 200,
  headers: { 'content-type': 'text/html; charset=utf-8' },
  body,
  bytes: Buffer.byteLength(body),
  ...overrides,
});

function makeVerifier(
  transport: (request: ReceiptFetchRequest) => Promise<ReceiptFetchResponse>,
  overrides: {
    sources?: readonly ReceiptSourceConfig[];
    parsers?: readonly ReceiptPageParser[];
    dns?: () => Promise<Array<{ address: string; family: number }>>;
    limits?: Partial<ReceiptVerifierLimits>;
  } = {},
) {
  return new ReceiptLinkVerifier({
    sources: overrides.sources ?? [SOURCE],
    parsers: overrides.parsers ?? [parser],
    transport,
    resolveDns: overrides.dns ?? publicDns,
    limits: overrides.limits,
  });
}

describe('receipt link verifier defaults', () => {
  it('ships no confirmed enabled hosts or parsers', () => {
    expect(DEFAULT_RECEIPT_SOURCES.every((source) => source.enabled === false)).toBe(true);
    const verifier = new ReceiptLinkVerifier();
    expect(verifier).toBeInstanceOf(ReceiptLinkVerifier);
  });

  it('lists the candidate Telebirr/CBE/EBirr/Coopay/Awash/ZamZam hosts but keeps them disabled', () => {
    expect(
      DEFAULT_RECEIPT_SOURCES.map((source) => [
        source.providerId,
        source.host,
        source.port,
        source.pathPrefix ?? null,
        source.enabled,
      ]),
    ).toEqual([
      ['telebirr', 'transactioninfo.ethiotelecom.et', 443, null, false],
      ['cbe', 'mbreciept.cbe.com.et', 443, null, false],
      ['ebirr', 'receipt.ebirr.com', 443, null, false],
      ['coopay', 'receipt.ebirr.com', 443, '/coopay', false],
      ['awash', 'awashpay.awashbank.com', 8225, null, false],
      ['zamzam', 'receipt.zamzambank.com.et', 443, null, false],
    ]);
  });

  it('rejects look-alike domains and wrong Coopay paths before any fetch', () => {
    const sources = [
      {
        providerId: 'telebirr',
        host: 'transactioninfo.ethiotelecom.et',
        port: 443,
        enabled: true,
        allowedContentTypes: ['text/html'],
      },
      {
        providerId: 'coopay',
        host: 'receipt.ebirr.com',
        port: 443,
        pathPrefix: '/coopay',
        enabled: true,
        allowedContentTypes: ['text/html'],
      },
    ];
    expect(
      validateReceiptUrl(
        'https://transactioninfo.ethiotelecom.et.evil.test/receipt/1',
        'telebirr',
        sources,
      ),
    ).toMatchObject({ ok: false, code: 'RECEIPT_HOST_NOT_ALLOWED' });
    expect(
      validateReceiptUrl('https://transactioninfo.ethiotelecom.et@evil.test/r', 'telebirr', sources),
    ).toMatchObject({ ok: false, code: 'RECEIPT_URL_USERINFO_NOT_ALLOWED' });
    expect(
      validateReceiptUrl('https://transactioninfo.ethiotelecom.et/r', 'cbe', sources),
    ).toMatchObject({ ok: false, code: 'RECEIPT_HOST_NOT_ALLOWED' });
    expect(
      validateReceiptUrl('https://receipt.ebirr.com/coopay/r/1', 'coopay', sources),
    ).toMatchObject({ ok: true });
    expect(
      validateReceiptUrl('https://receipt.ebirr.com/other/r/1', 'coopay', sources),
    ).toMatchObject({ ok: false, code: 'RECEIPT_URL_PATH_NOT_ALLOWED' });
  });
});

describe('receipt URL validation', () => {
  it('accepts only exact confirmed HTTPS host:port without userinfo/IP literals', () => {
    const sources = [
      SOURCE,
      { ...SOURCE, port: 8225, host: 'receipts.example.test' },
      { ...SOURCE, enabled: false, host: 'disabled.example.test' },
    ];
    expect(validateReceiptUrl('https://receipts.example.test/receipt/1', 'testbank', sources)).toMatchObject({
      ok: true,
      sourceKey: 'testbank:receipts.example.test:443',
    });
    expect(validateReceiptUrl('https://receipts.example.test:8225/r', 'testbank', sources)).toMatchObject({
      ok: true,
      sourceKey: 'testbank:receipts.example.test:8225',
    });
    for (const url of [
      'http://receipts.example.test/r',
      'https://user:pass@receipts.example.test/r',
      'https://127.0.0.1/r',
      'https://[::1]/r',
      'https://localhost/r',
      'https://receipts.example.test.evil.test/r',
      'javascript:alert(1)',
    ]) {
      const result = validateReceiptUrl(url, 'testbank', sources);
      expect(result.ok).toBe(false);
    }
    expect(validateReceiptUrl('https://other.example.test/r', 'testbank', sources)).toMatchObject({
      ok: false,
      code: 'RECEIPT_HOST_NOT_ALLOWED',
    });
    expect(validateReceiptUrl('https://disabled.example.test/r', 'testbank', sources)).toMatchObject({
      ok: false,
      code: 'RECEIPT_SOURCE_DISABLED',
    });
  });

  it('detects private, loopback, link-local and mapped IP ranges', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      '::',
      'fc00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
    ]) {
      expect(isBlockedReceiptIp(ip)).toBe(true);
    }
    expect(isBlockedReceiptIp('93.184.216.34')).toBe(false);
    expect(isBlockedReceiptIp('2606:4700:4700::1111')).toBe(false);
  });
});

describe('receipt link fetch hardening', () => {
  it('fetches an allowed link with a pinned address and returns parsed evidence without the raw URL', async () => {
    const seen: ReceiptFetchRequest[] = [];
    const verifier = makeVerifier(async (request) => {
      seen.push(request);
      return htmlResponse();
    });
    const rawUrl = 'https://receipts.example.test/receipt/TESTREF12345?token=secret';
    const result = await verifier.verify(rawUrl, {
      providerId: 'testbank',
      businessId: 'biz-1',
    });
    expect(result).toMatchObject({
      status: 'PARSED',
      host: 'receipts.example.test',
      evidence: { transactionRef: 'TESTREF12345', amountEtb: '500.00' },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0].pinned).toEqual({ address: '93.184.216.34', family: 4 });
    expect(seen[0].port).toBe(443);
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain('token=');
  });

  it('blocks a fake domain before DNS or network', async () => {
    const transport = vi.fn();
    const dns = vi.fn(publicDns);
    const verifier = makeVerifier(transport, { dns });
    const result = await verifier.verify('https://receipts.example.test.evil.test/r', {
      providerId: 'testbank',
      businessId: 'biz-1',
    });
    expect(result).toMatchObject({ status: 'FAILED', code: 'RECEIPT_HOST_NOT_ALLOWED' });
    expect(dns).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it('blocks private/loopback resolved addresses before connecting', async () => {
    const transport = vi.fn();
    for (const address of ['127.0.0.1', '10.1.2.3', '::1', '169.254.169.254']) {
      const verifier = makeVerifier(transport, {
        dns: async () => [{ address, family: address.includes(':') ? 6 : 4 }],
      });
      const result = await verifier.verify('https://receipts.example.test/r', {
        providerId: 'testbank',
        businessId: 'biz-1',
      });
      expect(result).toMatchObject({ status: 'FAILED', code: 'RECEIPT_ADDRESS_NOT_ALLOWED' });
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it('rejects any redirect response', async () => {
    const verifier = makeVerifier(async () =>
      htmlResponse('', { status: 302, headers: { location: 'https://receipts.example.test/other' } }),
    );
    const result = await verifier.verify('https://receipts.example.test/r', {
      providerId: 'testbank',
      businessId: 'biz-1',
    });
    expect(result).toMatchObject({ status: 'FAILED', code: 'RECEIPT_REDIRECT_BLOCKED' });
  });

  it('maps timeout and oversized responses to stable failures', async () => {
    const timeoutVerifier = makeVerifier(async () => {
      throw Object.assign(new Error('timeout'), { code: 'RECEIPT_FETCH_TIMEOUT' });
    });
    expect(
      await timeoutVerifier.verify('https://receipts.example.test/r', {
        providerId: 'testbank',
        businessId: 'biz-1',
      }),
    ).toMatchObject({ status: 'FAILED', code: 'RECEIPT_FETCH_TIMEOUT' });

    const largeVerifier = makeVerifier(
      async () => htmlResponse('x'.repeat(64), { bytes: 64 }),
      { limits: { maxBytes: 32 } },
    );
    expect(
      await largeVerifier.verify('https://receipts.example.test/r', {
        providerId: 'testbank',
        businessId: 'biz-1',
      }),
    ).toMatchObject({ status: 'FAILED', code: 'RECEIPT_RESPONSE_TOO_LARGE' });
  });

  it('enforces content type and treats unreadable pages as failure', async () => {
    const wrongType = makeVerifier(async () =>
      htmlResponse('<script>alert(1)</script>', {
        headers: { 'content-type': 'application/javascript' },
      }),
    );
    expect(
      await wrongType.verify('https://receipts.example.test/r', {
        providerId: 'testbank',
        businessId: 'biz-1',
      }),
    ).toMatchObject({ status: 'FAILED', code: 'RECEIPT_CONTENT_TYPE_NOT_ALLOWED' });

    const unreadable = makeVerifier(async () => htmlResponse('<html>nothing useful</html>'));
    expect(
      await unreadable.verify('https://receipts.example.test/r', {
        providerId: 'testbank',
        businessId: 'biz-1',
      }),
    ).toMatchObject({ status: 'FAILED', code: 'RECEIPT_UNREADABLE' });
  });

  it('requires a confirmed provider parser before fetching', async () => {
    const transport = vi.fn();
    const verifier = makeVerifier(transport, { parsers: [] });
    const result = await verifier.verify('https://receipts.example.test/r', {
      providerId: 'testbank',
      businessId: 'biz-1',
    });
    expect(result).toMatchObject({
      status: 'FAILED',
      code: 'RECEIPT_PAGE_PARSER_NOT_CONFIGURED',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('rate limits repeated fetches per business', async () => {
    const verifier = makeVerifier(async () => htmlResponse(), {
      limits: { businessPerMinute: 1, globalPerMinute: 100 },
    });
    const first = await verifier.verify('https://receipts.example.test/r', {
      providerId: 'testbank',
      businessId: 'biz-1',
    });
    const second = await verifier.verify('https://receipts.example.test/r', {
      providerId: 'testbank',
      businessId: 'biz-1',
    });
    expect(first.status).toBe('PARSED');
    expect(second).toMatchObject({ status: 'FAILED', code: 'RECEIPT_FETCH_RATE_LIMITED' });
  });
});
