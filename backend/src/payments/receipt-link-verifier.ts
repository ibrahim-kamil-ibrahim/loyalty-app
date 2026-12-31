import { createHash } from 'node:crypto';
import { promises as dnsPromises } from 'node:dns';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import {
  normalizeAccountIdentifier,
  normalizeCustomerPhone,
  normalizePaymentAmount,
  normalizeTransactionRef,
} from './payment-utils.js';

/**
 * Server-side verification of official receipt links found in payment SMS.
 *
 * The mobile app never fetches these links. A link is fetched only when its
 * provider, exact hostname and effective port are in the confirmed allowlist
 * AND a parser validated from a real provider sample is registered. No hosts or
 * page formats are guessed here.
 */
export type ReceiptSourceConfig = {
  providerId: string;
  /** Exact lowercase hostname, no scheme/path. */
  host: string;
  /** Effective HTTPS port (443 when the URL omits a port). */
  port: number;
  /** Optional required pathname prefix (for example `/coopay`). */
  pathPrefix?: string;
  /** Must stay false until operations confirms this is an official source. */
  enabled: boolean;
  allowedContentTypes: readonly string[];
  maxBytes?: number;
  timeoutMs?: number;
};

/**
 * Unconfirmed candidates only. Both remain disabled until the account owner
 * explicitly confirms each exact host:port. Receipt parsing stays disabled
 * until anonymized real receipt samples are supplied and a parser is reviewed.
 */
export const DEFAULT_RECEIPT_SOURCES: readonly ReceiptSourceConfig[] = [
  {
    providerId: 'telebirr',
    host: 'transactioninfo.ethiotelecom.et',
    port: 443,
    enabled: false,
    allowedContentTypes: ['text/html'],
  },
  {
    providerId: 'cbe',
    host: 'mbreciept.cbe.com.et',
    port: 443,
    enabled: false,
    allowedContentTypes: ['text/html'],
  },
  {
    providerId: 'ebirr',
    host: 'receipt.ebirr.com',
    port: 443,
    enabled: false,
    allowedContentTypes: ['text/html'],
  },
  {
    providerId: 'coopay',
    host: 'receipt.ebirr.com',
    port: 443,
    pathPrefix: '/coopay',
    enabled: false,
    allowedContentTypes: ['text/html'],
  },
  {
    providerId: 'awash',
    host: 'awashpay.awashbank.com',
    port: 8225,
    enabled: false,
    allowedContentTypes: ['text/html'],
  },
  {
    providerId: 'zamzam',
    host: 'receipt.zamzambank.com.et',
    port: 443,
    enabled: false,
    allowedContentTypes: ['text/html'],
  },
];

export type ReceiptEvidence = {
  transactionRef: string;
  amountEtb: string;
  transactionAt: Date;
  payerName: string | null;
  payerPhone: string | null;
  receiverName: string | null;
  receiverAccount: string | null;
  /** Optional status exposed by the receipt page; absent means parsed successfully. */
  status?: string | null;
};

export type ReceiptPageParserInput = {
  body: string;
  contentType: string;
  source: ReceiptSourceConfig;
};

export interface ReceiptPageParser {
  readonly providerId: string;
  parse(input: ReceiptPageParserInput): ReceiptEvidence | null;
}

/** No production parsers are registered: formats must come from real samples. */
export const DEFAULT_RECEIPT_PARSERS: readonly ReceiptPageParser[] = [];

export type PinnedAddress = { address: string; family: 4 | 6 };

export type ReceiptFetchRequest = {
  url: URL;
  host: string;
  port: number;
  pinned: PinnedAddress;
  timeoutMs: number;
  maxBytes: number;
};

export type ReceiptFetchResponse = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  bytes: number;
};

export type ReceiptTransport = (request: ReceiptFetchRequest) => Promise<ReceiptFetchResponse>;
export type ReceiptDnsResolver = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

export type ReceiptLinkVerification =
  | {
      status: 'PARSED';
      host: string;
      urlHash: string;
      sourceKey: string;
      evidence: ReceiptEvidence;
    }
  | {
      status: 'FAILED';
      code: string;
      host: string | null;
      urlHash: string | null;
    };

export type ReceiptVerifierLimits = {
  timeoutMs: number;
  maxBytes: number;
  globalPerMinute: number;
  businessPerMinute: number;
};

const DEFAULT_LIMITS: ReceiptVerifierLimits = {
  timeoutMs: 5_000,
  maxBytes: 512 * 1024,
  globalPerMinute: 60,
  businessPerMinute: 10,
};

const ALLOWED_RECEIPT_MIME_TYPES = new Set(['text/html', 'application/json', 'text/plain']);

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function failed(
  code: string,
  host: string | null = null,
  urlHash: string | null = null,
): ReceiptLinkVerification {
  return { status: 'FAILED', code, host, urlHash };
}

function ipv4Blocked(address: string): boolean {
  const parts = address.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function expandIpv6(address: string): number[] | null {
  let value = address.toLowerCase();
  const zone = value.indexOf('%');
  if (zone >= 0) value = value.slice(0, zone);
  const halves = value.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const groups = [...head, ...Array(Math.max(0, missing)).fill('0'), ...tail];
  if (groups.length !== 8) return null;
  const parsed = groups.map((group) => Number.parseInt(group, 16));
  if (parsed.some((part) => !Number.isInteger(part) || part < 0 || part > 0xffff)) return null;
  return parsed;
}

/** True for loopback, private, link-local, CGNAT, multicast, documentation and mapped ranges. */
export function isBlockedReceiptIp(address: string): boolean {
  const value = address.trim();
  const zone = value.indexOf('%');
  const clean = zone >= 0 ? value.slice(0, zone) : value;
  if (isIP(clean) === 4) return ipv4Blocked(clean);
  if (isIP(clean) !== 6) return true;

  const dotted = clean.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) {
    const prefix = dotted[1];
    const embeddedV4 = dotted[2];
    const groups = expandIpv6(`${prefix}0:0`);
    if (!groups) return true;
    const mapped = groups.slice(0, 6).every((part) => part === 0) && groups[6] === 0xffff;
    if (mapped || prefix === '::' || prefix === '::ffff:') {
      return ipv4Blocked(embeddedV4);
    }
    return true;
  }

  const groups = expandIpv6(clean);
  if (!groups) return true;
  const [g0, g1, g2, g3, g4, g5, g6] = groups;

  // :: and ::1
  if ([g0, g1, g2, g3, g4, g5, g6].every((part) => part === 0)) {
    return true;
  }
  // IPv4-mapped ::ffff:0:0/96 and IPv4-compatible ::/96
  const firstFiveZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (firstFiveZero && g5 === 0xffff) {
    const v4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
    return ipv4Blocked(v4);
  }
  if (firstFiveZero && g5 === 0 && g6 === 0 && groups[7] === 1) return true;

  // fc00::/7 unique local, fe80::/10 and fec0::/10 link/site local
  if ((g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) {
    return true;
  }
  // ff00::/8 multicast
  if ((g0 & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 documentation
  if (g0 === 0x2001 && g1 === 0x0db8) return true;

  return false;
}

export function validateReceiptUrl(
  rawUrl: string,
  providerId: string,
  sources: readonly ReceiptSourceConfig[],
):
  | { ok: true; url: URL; source: ReceiptSourceConfig; sourceKey: string; urlHash: string }
  | { ok: false; code: string; host: string | null; urlHash: string | null } {
  const raw = rawUrl.trim();
  if (!raw || raw.length > 2048) {
    return { ok: false, code: 'RECEIPT_URL_INVALID', host: null, urlHash: null };
  }
  const urlHash = sha256(raw);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, code: 'RECEIPT_URL_INVALID', host: null, urlHash };
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:') {
    return { ok: false, code: 'RECEIPT_URL_UNSUPPORTED_SCHEME', host, urlHash };
  }
  if (url.username || url.password) {
    return { ok: false, code: 'RECEIPT_URL_USERINFO_NOT_ALLOWED', host, urlHash };
  }
  if (
    !host ||
    host.startsWith('[') ||
    host.endsWith('.localhost') ||
    host === 'localhost' ||
    isIP(host) !== 0
  ) {
    return { ok: false, code: 'RECEIPT_URL_IP_OR_LOCALHOST_NOT_ALLOWED', host: host || null, urlHash };
  }
  const effectivePort = url.port ? Number(url.port) : 443;
  const provider = providerId.trim().toLowerCase();
  const source = sources.find(
    (row) =>
      row.providerId.toLowerCase() === provider &&
      row.host.toLowerCase() === host &&
      row.port === effectivePort,
  );
  if (!source) {
    return { ok: false, code: 'RECEIPT_HOST_NOT_ALLOWED', host, urlHash };
  }
  if (source.pathPrefix) {
    const prefix = source.pathPrefix.endsWith('/')
      ? source.pathPrefix.slice(0, -1)
      : source.pathPrefix;
    if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
      return { ok: false, code: 'RECEIPT_URL_PATH_NOT_ALLOWED', host, urlHash };
    }
  }
  if (!source.enabled) {
    return { ok: false, code: 'RECEIPT_SOURCE_DISABLED', host, urlHash };
  }
  return {
    ok: true,
    url,
    source,
    sourceKey: `${source.providerId}:${source.host}:${source.port}`,
    urlHash,
  };
}

function normalizeEvidence(raw: ReceiptEvidence | null): ReceiptEvidence | null {
  if (!raw || typeof raw !== 'object') return null;
  const transactionRef = normalizeTransactionRef(raw.transactionRef);
  if (!transactionRef) return null;
  const amount = normalizePaymentAmount(String(raw.amountEtb ?? ''));
  if (!amount.ok) return null;
  const transactionAt =
    raw.transactionAt instanceof Date ? raw.transactionAt : new Date(String(raw.transactionAt ?? ''));
  if (Number.isNaN(transactionAt.getTime())) return null;
  const payerName = typeof raw.payerName === 'string' ? raw.payerName.trim() || null : null;
  const payerPhone = normalizeCustomerPhone(raw.payerPhone);
  const receiverName =
    typeof raw.receiverName === 'string' ? raw.receiverName.trim() || null : null;
  const receiverAccountRaw =
    typeof raw.receiverAccount === 'string' ? raw.receiverAccount.trim() || null : null;
  const receiverAccountNormalized = normalizeAccountIdentifier(receiverAccountRaw);
  if (!payerName && !payerPhone) return null;
  if (!receiverName && !receiverAccountNormalized) return null;
  const status = typeof raw.status === 'string' ? raw.status.trim() || null : null;
  return {
    transactionRef,
    amountEtb: amount.amount,
    transactionAt,
    payerName,
    payerPhone,
    receiverName,
    receiverAccount: receiverAccountNormalized?.normalized ?? null,
    ...(status ? { status } : {}),
  };
}

/**
 * Default transport uses TLS with normal certificate verification while the
 * socket-level DNS lookup is pinned to the already validated address.
 */
export const httpsReceiptTransport: ReceiptTransport = (params) =>
  new Promise<ReceiptFetchResponse>((resolve, reject) => {
    const family = params.pinned.family;
    const lookup = ((
      _hostname: string,
      options: unknown,
      callback?: (err: NodeJS.ErrnoException | null, address: unknown, fam?: number) => void,
    ) => {
      const maybeCallback = typeof options === 'function' ? options : callback;
      const cb = maybeCallback as (
        err: NodeJS.ErrnoException | null,
        address: unknown,
        fam?: number,
      ) => void;
      if (!cb) return;
      const wantsAll =
        typeof options === 'object' && options !== null && 'all' in options && Boolean(
          (options as { all?: unknown }).all,
        );
      if (wantsAll) cb(null, [{ address: params.pinned.address, family }]);
      else cb(null, params.pinned.address, family);
    }) as unknown as LookupFunction;

    const req = httpsRequest(
      {
        protocol: 'https:',
        hostname: params.host,
        port: params.port,
        path: `${params.url.pathname}${params.url.search}`,
        method: 'GET',
        servername: params.host,
        rejectUnauthorized: true,
        agent: false,
        lookup,
        headers: {
          Accept: 'text/html,application/json;q=0.9,text/plain;q=0.8',
          'Accept-Encoding': 'identity',
          'User-Agent': 'WAFA-Receipt-Verifier/1.0',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const headers = res.headers;
        const contentLength = Number(headers['content-length'] ?? '0');
        if (Number.isFinite(contentLength) && contentLength > params.maxBytes) {
          res.resume();
          const error = Object.assign(new Error('Receipt response too large'), {
            code: 'RECEIPT_RESPONSE_TOO_LARGE',
          });
          reject(error);
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          resolve({ status, headers, body: '', bytes: 0 });
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        let done = false;
        res.on('data', (chunk: Buffer) => {
          if (done) return;
          bytes += chunk.length;
          if (bytes > params.maxBytes) {
            done = true;
            res.destroy();
            reject(
              Object.assign(new Error('Receipt response too large'), {
                code: 'RECEIPT_RESPONSE_TOO_LARGE',
              }),
            );
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (done) return;
          done = true;
          resolve({
            status,
            headers,
            body: Buffer.concat(chunks).toString('utf8'),
            bytes,
          });
        });
        res.on('error', (error) => {
          if (!done) reject(error);
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy(
        Object.assign(new Error('Receipt request timed out'), { code: 'RECEIPT_FETCH_TIMEOUT' }),
      );
    }, params.timeoutMs);
    timer.unref?.();
    req.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.on('close', () => clearTimeout(timer));
    req.end();
  });

const defaultDnsResolver: ReceiptDnsResolver = async (hostname) => {
  const rows = await dnsPromises.lookup(hostname, { all: true, verbatim: true });
  return rows.map((row) => ({
    address: row.address,
    family: row.family === 6 ? 6 : 4,
  }));
};

class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  tryConsume(keys: Array<{ key: string; limit: number }>, now: number): boolean {
    const windowMs = 60_000;
    for (const { key, limit } of keys) {
      const current = (this.hits.get(key) ?? []).filter((at) => now - at < windowMs);
      this.hits.set(key, current);
      if (current.length >= limit) return false;
    }
    if (this.hits.size > 2000) {
      for (const [key, list] of this.hits) {
        const fresh = list.filter((at) => now - at < windowMs);
        if (fresh.length === 0) this.hits.delete(key);
        else this.hits.set(key, fresh);
      }
    }
    for (const { key } of keys) {
      const current = this.hits.get(key) ?? [];
      current.push(now);
      this.hits.set(key, current);
    }
    return true;
  }
}

export type ReceiptVerifierOptions = {
  sources?: readonly ReceiptSourceConfig[];
  parsers?: readonly ReceiptPageParser[];
  transport?: ReceiptTransport;
  resolveDns?: ReceiptDnsResolver;
  now?: () => number;
  limits?: Partial<ReceiptVerifierLimits>;
};

export class ReceiptLinkVerifier {
  private readonly sources: readonly ReceiptSourceConfig[];
  private readonly parsers = new Map<string, ReceiptPageParser>();
  private readonly transport: ReceiptTransport;
  private readonly resolveDns: ReceiptDnsResolver;
  private readonly now: () => number;
  private readonly limits: ReceiptVerifierLimits;
  private readonly limiter = new SlidingWindowRateLimiter();

  constructor(options: ReceiptVerifierOptions = {}) {
    this.sources = options.sources ?? DEFAULT_RECEIPT_SOURCES;
    for (const parser of options.parsers ?? DEFAULT_RECEIPT_PARSERS) {
      this.parsers.set(parser.providerId.toLowerCase(), parser);
    }
    this.transport = options.transport ?? httpsReceiptTransport;
    this.resolveDns = options.resolveDns ?? defaultDnsResolver;
    this.now = options.now ?? (() => Date.now());
    this.limits = { ...DEFAULT_LIMITS, ...options.limits };
  }

  async verify(
    rawUrl: string,
    context: { providerId: string; businessId: string },
  ): Promise<ReceiptLinkVerification> {
    const providerId = context.providerId.trim().toLowerCase();
    const validated = validateReceiptUrl(rawUrl, providerId, this.sources);
    if (!validated.ok) {
      return failed(validated.code, validated.host, validated.urlHash);
    }
    const { url, source, sourceKey, urlHash } = validated;
    const host = source.host;

    const parser = this.parsers.get(providerId);
    if (!parser) {
      return failed('RECEIPT_PAGE_PARSER_NOT_CONFIGURED', host, urlHash);
    }

    const now = this.now();
    const allowedByRate = this.limiter.tryConsume(
      [
        { key: `business:${context.businessId}`, limit: this.limits.businessPerMinute },
        { key: 'global', limit: this.limits.globalPerMinute },
      ],
      now,
    );
    if (!allowedByRate) {
      return failed('RECEIPT_FETCH_RATE_LIMITED', host, urlHash);
    }

    let addresses: Array<{ address: string; family: number }>;
    try {
      addresses = await this.resolveDns(host);
    } catch {
      return failed('RECEIPT_DNS_FAILED', host, urlHash);
    }
    if (
      addresses.length === 0 ||
      addresses.some((row) => isBlockedReceiptIp(row.address) || isIP(row.address) === 0)
    ) {
      return failed('RECEIPT_ADDRESS_NOT_ALLOWED', host, urlHash);
    }
    const pinnedRow = addresses[0];
    const pinned: PinnedAddress = {
      address: pinnedRow.address,
      family: isIP(pinnedRow.address) === 6 ? 6 : 4,
    };
    const timeoutMs = source.timeoutMs ?? this.limits.timeoutMs;
    const maxBytes = Math.min(source.maxBytes ?? this.limits.maxBytes, this.limits.maxBytes);

    let response: ReceiptFetchResponse;
    try {
      response = await this.transport({ url, host, port: source.port, pinned, timeoutMs, maxBytes });
    } catch (error) {
      const code =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : 'RECEIPT_FETCH_FAILED';
      const stable = code.startsWith('RECEIPT_') ? code : 'RECEIPT_FETCH_FAILED';
      return failed(stable, host, urlHash);
    }

    if (response.status >= 300 && response.status < 400) {
      return failed('RECEIPT_REDIRECT_BLOCKED', host, urlHash);
    }
    if (response.status < 200 || response.status >= 300) {
      return failed('RECEIPT_FETCH_FAILED', host, urlHash);
    }
    if (response.bytes > maxBytes || Buffer.byteLength(response.body, 'utf8') > maxBytes) {
      return failed('RECEIPT_RESPONSE_TOO_LARGE', host, urlHash);
    }

    const encoding = String(response.headers['content-encoding'] ?? 'identity').toLowerCase();
    if (encoding && encoding !== 'identity') {
      return failed('RECEIPT_UNSUPPORTED_CONTENT_ENCODING', host, urlHash);
    }
    const rawContentType = String(response.headers['content-type'] ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const allowedTypes = new Set(
      source.allowedContentTypes.filter((type) => ALLOWED_RECEIPT_MIME_TYPES.has(type)),
    );
    if (!rawContentType || !allowedTypes.has(rawContentType)) {
      return failed('RECEIPT_CONTENT_TYPE_NOT_ALLOWED', host, urlHash);
    }

    let evidence: ReceiptEvidence | null = null;
    try {
      evidence = normalizeEvidence(
        parser.parse({ body: response.body, contentType: rawContentType, source }),
      );
    } catch {
      evidence = null;
    }
    if (!evidence) {
      return failed('RECEIPT_UNREADABLE', host, urlHash);
    }
    return {
      status: 'PARSED',
      host,
      urlHash,
      sourceKey,
      evidence,
    };
  }
}

export const defaultReceiptLinkVerifier = new ReceiptLinkVerifier();
export const RECEIPT_LINK_VERIFIER = Symbol('RECEIPT_LINK_VERIFIER');
