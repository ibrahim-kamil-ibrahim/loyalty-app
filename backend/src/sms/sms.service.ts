import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';

/** GeezSMS HTTP endpoint (GET, query parameters only). */
export const GEEZSMS_ENDPOINT = 'https://api.geezsms.com/api/v1/sms/send';

/** A message up to this length is sent as a single SMS. */
export const SMS_MAX_CHARS = 160;
/** Longer messages are split into chunks of this size (multi-part concatenation). */
export const SMS_CHUNK_CHARS = 153;

const REQUEST_TIMEOUT_MS = 20_000;

export type SmsStatus = 'sent' | 'skipped' | 'failed';

export type SmsSkipReason =
  | 'disabled'
  | 'missing-token'
  | 'missing-sender'
  | 'test-environment';

export type SmsResult = {
  status: SmsStatus;
  /** Chunks attempted (0 when skipped or when the number was invalid). */
  chunks: number;
  error?: string;
  reason?: SmsSkipReason;
};

/**
 * SMS delivery through GeezSMS, plus the helpers used by the OTP flow and by
 * in-app notification events.
 *
 * Rules enforced here:
 * - the API token and sender are read from configuration, never hardcoded and
 *   never written to logs (request URLs are logged with token/message masked);
 * - every number is normalized to `251XXXXXXXXX` and validated before sending;
 * - long messages are split into 153-character chunks and sent sequentially;
 * - a missing/disabled configuration is a safe no-op, not a crash;
 * - delivery failures are logged and returned, never thrown into a business
 *   action (a gateway outage must not fail an earn or an OTP request).
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);
  private readonly enabled: boolean;
  private readonly token: string;
  private readonly sender: string;
  private readonly shortcodeId: string | undefined;
  private readonly allowInTests: boolean;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
    @Optional() options: { allowInTests?: boolean } = {},
  ) {
    this.enabled = (config.get<string>('SMS_ENABLED') ?? '').trim().toLowerCase() === 'true';
    this.token = (config.get<string>('GEEZSMS_TOKEN') ?? '').trim();
    this.sender = (config.get<string>('GEEZSMS_SENDER') ?? '').trim();
    this.shortcodeId = (config.get<string>('GEEZSMS_SHORTCODE_ID') ?? '').trim() || undefined;

    // Tests may exercise the real send path with a mocked fetch; every other
    // runtime refuses to call the gateway from a test runner.
    this.allowInTests = options.allowInTests ?? false;
  }

  /** True when the gateway is configured and safe to call in this runtime. */
  isEnabled(): boolean {
    return this.unavailableReason() === null;
  }

  /**
   * Sends `message` to `rawPhone` (any common Ethiopian format).
   *
   * Never throws. Returns `skipped` when SMS is disabled/unconfigured or when
   * running under a test runner, and `failed` for invalid numbers or provider
   * errors. Each attempt is logged with a masked phone and URL.
   */
  async sendSMS(rawPhone: string, message: string): Promise<SmsResult> {
    const phone = normalizePhone(rawPhone);
    const skip = this.unavailableReason();

    if (skip) {
      this.logAttempt({ phone, status: 'skipped', detail: `reason=${skip}` });
      return { status: 'skipped', chunks: 0, reason: skip };
    }

    if (!isValidEthiopianPhone(phone)) {
      const error = 'Invalid Ethiopian phone number';
      this.logAttempt({ phone, status: 'failed', detail: error });
      return { status: 'failed', chunks: 0, error };
    }

    const text = typeof message === 'string' ? message.trim() : '';
    if (!text) {
      const error = 'SMS message is empty';
      this.logAttempt({ phone, status: 'failed', detail: error });
      return { status: 'failed', chunks: 0, error };
    }

    const chunks = splitMessage(text);
    for (let index = 0; index < chunks.length; index += 1) {
      const outcome = await this.sendChunk(phone, chunks[index], index, chunks.length);
      if (!outcome.ok) {
        return { status: 'failed', chunks: index + 1, error: outcome.error };
      }
    }

    return { status: 'sent', chunks: chunks.length };
  }

  /**
   * Mirrors an in-app notification over SMS for the given users.
   *
   * Called fire-and-forget from `PushService`: it never throws, skips users who
   * are not active, and is a no-op when the gateway is disabled.
   */
  async notifyUsers(
    userIds: string[],
    payload: { title?: string; body?: string; text?: string },
  ): Promise<void> {
    if (userIds.length === 0 || this.unavailableReason()) return;

    try {
      const users = await this.prisma.user.findMany({
        where: { id: { in: [...new Set(userIds)] }, status: 'ACTIVE' },
        select: { phone: true },
      });
      if (users.length === 0) return;

      const text = payload.text ?? `${payload.title ?? ''}: ${payload.body ?? ''}`;
      for (const user of users) {
        await this.sendSMS(user.phone, text);
      }
    } catch (error) {
      this.logger.warn(
        `SMS notification delivery failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async sendChunk(
    phone: string,
    message: string,
    index: number,
    total: number,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const params = new URLSearchParams({
      token: this.token,
      phone,
      msg: message,
      sender: this.sender,
    });
    if (this.shortcodeId) params.set('shortcode_id', this.shortcodeId);

    const url = `${GEEZSMS_ENDPOINT}?${params.toString()}`;
    const safeUrl = safeRequestUrl(params);
    const chunk = `${index + 1}/${total}`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'GET',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const detail = describeFetchError(error);
      this.logAttempt({
        phone,
        status: 'failed',
        chunk,
        chars: message.length,
        url: safeUrl,
        detail: `request-error "${detail}"`,
      });
      return { ok: false, error: `GeezSMS request failed: ${detail}` };
    }

    const raw = await response.text().catch(() => '');
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      body = { raw };
    }

    const ok = response.ok && isGeezSuccess(body);
    this.logAttempt({
      phone,
      status: ok ? 'sent' : 'failed',
      chunk,
      http: response.status,
      chars: message.length,
      url: safeUrl,
      detail: `provider=${truncateJson(body)}`,
    });

    if (!ok) {
      return {
        ok: false,
        error: `GeezSMS failed (HTTP ${response.status}): ${failureMessage(body, raw)}`,
      };
    }
    return { ok: true };
  }

  private unavailableReason(): SmsSkipReason | null {
    if (
      !this.allowInTests &&
      (process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST))
    ) {
      return 'test-environment';
    }
    if (!this.enabled) return 'disabled';
    if (!this.token) return 'missing-token';
    if (!this.sender) return 'missing-sender';
    return null;
  }

  private logAttempt(input: {
    phone: string;
    status: SmsStatus;
    chunk?: string;
    http?: number;
    chars?: number;
    url?: string;
    detail: string;
  }): void {
    const line = [
      'SMS attempt',
      `phone=${maskPhone(input.phone)}`,
      input.chunk ? `chunk=${input.chunk}` : null,
      `status=${input.status}`,
      input.chars !== undefined ? `chars=${input.chars}` : null,
      `http=${input.http ?? 'n/a'}`,
      input.url ? `url=${input.url}` : null,
      `at=${new Date().toISOString()}`,
      input.detail,
    ]
      .filter((part): part is string => part !== null)
      .join(' ');

    const safe = this.redact(line);
    if (input.status === 'failed') this.logger.warn(safe);
    else this.logger.log(safe);
  }

  /** Belt-and-braces: the token can never reach a log line. */
  private redact(text: string): string {
    if (!this.token) return text;
    return text.split(this.token).join('***');
  }
}

/** Known placeholder numbers that must never receive a real SMS. */
const DUMMY_PHONES = new Set([
  '251000000000', // 0000000000
  '251900000000', // 0900000000
  '251700000000', // 0700000000 / 251700000000
  '251970000000', // 09700000000
]);

/** Strips separators, converts a local leading 0 to 251, returns digits only. */
export function normalizePhone(raw: string): string {
  // The leading `+` is a non-digit too, so this also drops it.
  let phone = String(raw ?? '').replace(/\D/g, '');
  if (phone.startsWith('0') && phone.length >= 9 && phone.length <= 10) {
    phone = `251${phone.slice(1)}`;
  }
  // "+251 (0) 911 000 011" keeps the trunk 0 after the country code.
  if (phone.startsWith('2510') && phone.length === 13) {
    phone = `251${phone.slice(4)}`;
  }
  return phone;
}

/** Final format must be `251` + 9 digits, with dummy placeholders rejected. */
export function isValidEthiopianPhone(phone: string): boolean {
  if (!/^251\d{9}$/.test(phone)) return false;
  if (DUMMY_PHONES.has(phone)) return false;

  const subscriber = phone.slice(3);
  if (/^0+$/.test(subscriber)) return false; // 251000000000
  if (/^(\d)0{7,}$/.test(subscriber)) return false; // 251900000000, 251700000000
  if (/^(\d)\1{8}$/.test(subscriber)) return false; // 251999999999
  return true;
}

/** GSM-7 basic + extension characters (single SMS = 160, multipart = 153). */
const GSM7_PATTERN =
  /^[A-Za-z0-9@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]*$/;

/** Unicode/non-GSM messages (e.g. Amharic) use 70 chars, or 67 per part. */
export const SMS_UNICODE_MAX_CHARS = 70;
export const SMS_UNICODE_CHUNK_CHARS = 67;

function isGsm7(message: string): boolean {
  return GSM7_PATTERN.test(message);
}

/**
 * Splits an SMS by Unicode code points. GSM-7 text keeps 160/153 limits;
 * Unicode text (Amharic, emoji, etc.) uses 70 chars or 67 per part.
 */
export function splitMessage(message: string): string[] {
  const chars = Array.from(message);
  const gsm = isGsm7(message);
  const max = gsm ? SMS_MAX_CHARS : SMS_UNICODE_MAX_CHARS;
  const chunkSize = gsm ? SMS_CHUNK_CHARS : SMS_UNICODE_CHUNK_CHARS;

  if (chars.length <= max) return [message];

  const chunks: string[] = [];
  for (let index = 0; index < chars.length; index += chunkSize) {
    chunks.push(chars.slice(index, index + chunkSize).join(''));
  }
  return chunks;
}

/**
 * GeezSMS reports success as `{ "error": false }`; some deployments wrap it in
 * `{ "data": { "error": false, ... } }`. Both are accepted.
 */
export function isGeezSuccess(body: unknown): boolean {
  if (!isRecord(body)) return false;
  if (body.error === false) return true;
  return isRecord(body.data) && body.data.error === false;
}

/** `251911000011` → `25191****11` (never log a full phone number). */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8) return '***';
  return `${digits.slice(0, 5)}****${digits.slice(-2)}`;
}

/** Request URL for logs: token and message body redacted, phone masked. */
function safeRequestUrl(params: URLSearchParams): string {
  const safe = new URLSearchParams(params);
  safe.set('token', '***');
  safe.set('msg', `***(${params.get('msg')?.length ?? 0} chars)`);
  safe.set('phone', maskPhone(params.get('phone') ?? ''));
  return `${GEEZSMS_ENDPOINT}?${safe.toString()}`;
}

function failureMessage(body: unknown, raw: string): string {
  if (isRecord(body)) {
    const nested = isRecord(body.data) ? body.data : undefined;
    const message = nested?.msg ?? nested?.message ?? body.msg ?? body.message ?? body.error;
    if (typeof message === 'string' && message.trim()) return message.trim();
  }
  return raw.trim().slice(0, 200) || 'no response body';
}

/** `fetch failed` alone hides the useful part; append the node cause. */
function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);

  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause instanceof Error && cause.message && cause.message !== error.message) {
    return `${error.message} (${cause.message})`;
  }
  if (isRecord(cause) && typeof cause.code === 'string') {
    return `${error.message} (${cause.code})`;
  }
  return error.message;
}

function truncateJson(body: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(body);
  } catch {
    text = String(body);
  }
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
