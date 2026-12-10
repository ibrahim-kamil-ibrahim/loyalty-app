/**
 * The seam between auth and whatever actually delivers a message.
 *
 * Swap the provider in `AuthModule` (or bind a different implementation to
 * `SMS_PROVIDER`) to plug in an Ethiopian gateway (e.g. Ethio Telecom / Safaricom
 * HTTP API) without touching auth logic.
 */
export const SMS_PROVIDER = 'SMS_PROVIDER';

export interface SmsProvider {
  /**
   * Deliver `message` to an E.164 phone number. Implementations must not log
   * the message body in production.
   */
  send(to: string, message: string): Promise<void>;
}
