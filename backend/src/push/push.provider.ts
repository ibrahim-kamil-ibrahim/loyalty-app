/** DI token for the push transport. */
export const PUSH_PROVIDER = 'PUSH_PROVIDER';

export type PushMessage = {
  /** FCM registration token of one device. */
  token: string;
  title: string;
  body: string;
  /** Small string map the app can read (never personal data). */
  data?: Record<string, string>;
};

export type PushSendResult = {
  /** Tokens FCM says are dead; the caller prunes them. */
  invalidTokens: string[];
};

/**
 * Transport seam, mirroring the SMS provider: swap the implementation
 * (console in dev, Firebase Cloud Messaging in production) without touching
 * business code.
 */
export interface PushProvider {
  readonly name: string;
  send(messages: PushMessage[]): Promise<PushSendResult>;
}
