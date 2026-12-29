/**
 * Centralized WAFA SMS templates.
 *
 * Branding rules:
 *  - product name is always "WAFA" (no legacy "OneCo Loyalty" wording);
 *  - the app is called the "WAFA app";
 *  - business-scoped messages start with "{businessName}:";
 *  - messages without a business start with "WAFA";
 *  - "1 coin" / "2 coins" grammar is always respected;
 *  - appLink / termsLink / supportPhone come from configuration only
 *    (WAFA_APP_LINK, WAFA_TERMS_LINK, WAFA_SUPPORT_PHONE). When a value is
 *    missing, its whole phrase is omitted — no placeholder values are invented.
 */

export const SENDER_NAME_MAX_CHARS = 20;

export type SmsTemplateConfig = {
  appLink?: string;
  termsLink?: string;
  supportPhone?: string;
};

function cleanConfigValue(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Reads optional SMS variables from the environment/config. */
export function smsTemplateConfig(env: NodeJS.ProcessEnv = process.env): SmsTemplateConfig {
  return {
    appLink: cleanConfigValue(env.WAFA_APP_LINK),
    termsLink: cleanConfigValue(env.WAFA_TERMS_LINK),
    supportPhone: cleanConfigValue(env.WAFA_SUPPORT_PHONE),
  };
}

/** "1 coin" for one, "{n} coins" otherwise. */
export function coinLabel(coins: number): string {
  return `${coins} ${coins === 1 ? 'coin' : 'coins'}`;
}

/** Business prefix, or WAFA when no business name is available. */
export function brandPrefix(businessName?: string | null): string {
  const name = (businessName ?? '').trim();
  return name.length > 0 ? name : 'WAFA';
}

function optionalPhrase(prefix: string, value: string | undefined): string {
  return value ? ` ${prefix}${value}` : '';
}

/** Converts sender full name/phone into a safe transfer label (<=20 chars). */
export function formatTransferSenderName(
  fullName: string | null | undefined,
  phone: string,
): string {
  const cleaned = (fullName ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\bhttps?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/\bt\.me\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const limited = Array.from(cleaned).slice(0, SENDER_NAME_MAX_CHARS).join('').trim();
  return limited.length > 0 ? limited : phone;
}

// ---------------------------------------------------------------------------
// Authentication / OTP
// ---------------------------------------------------------------------------

export function formatLoginOtpSms(params: { code: string; minutes: number }): string {
  return `WAFA: Your verification code is ${params.code}. Valid for ${params.minutes} minutes. Do not share it.`;
}

export function formatRedeemOtpSms(params: {
  businessName?: string | null;
  code: string;
  priceCoins: number;
  serviceName: string;
  minutes: number;
}): string {
  return (
    `${brandPrefix(params.businessName)}: Code ${params.code} redeems ` +
    `${coinLabel(params.priceCoins)} for ${params.serviceName}. ` +
    `Give it to staff only if you agree. Valid ${params.minutes} min.`
  );
}

// ---------------------------------------------------------------------------
// Earn / onboarding
// ---------------------------------------------------------------------------

export function formatNewUnclaimedCustomerSms(params: {
  businessName?: string | null;
  coins: number;
  config?: SmsTemplateConfig;
}): string {
  const cfg = params.config ?? smsTemplateConfig();
  return (
    `${brandPrefix(params.businessName)}: Welcome! You earned ${coinLabel(params.coins)}.` +
    optionalPhrase('Get the WAFA app: ', cfg.appLink) +
    optionalPhrase('Terms: ', cfg.termsLink) +
    optionalPhrase('Opt out: ', cfg.supportPhone)
  );
}

export function formatExistingCustomerSms(params: {
  businessName?: string | null;
  coins: number;
  balanceAfter: number;
  config?: SmsTemplateConfig;
}): string {
  const cfg = params.config ?? smsTemplateConfig();
  return (
    `${brandPrefix(params.businessName)}: +${coinLabel(params.coins)}. ` +
    `Balance: ${params.balanceAfter}.` +
    optionalPhrase('Opt out: ', cfg.supportPhone)
  );
}

export function formatOwnerAddedCustomerSms(params: {
  businessName?: string | null;
  customerCode: string;
  coins: number;
  config?: SmsTemplateConfig;
}): string {
  const cfg = params.config ?? smsTemplateConfig();
  const balancePart =
    params.coins > 0
      ? ` Your Customer ID is ${params.customerCode} with ${coinLabel(params.coins)} waiting.`
      : ` Your Customer ID is ${params.customerCode}.`;
  return (
    `${brandPrefix(params.businessName)}: Welcome!${balancePart}` +
    optionalPhrase('Get the WAFA app: ', cfg.appLink) +
    optionalPhrase('Opt out: ', cfg.supportPhone)
  );
}

// ---------------------------------------------------------------------------
// Redemptions
// ---------------------------------------------------------------------------

export function formatRedemptionSuccessSms(params: {
  businessName?: string | null;
  serviceName: string;
  priceCoins: number;
  balanceAfter: number;
}): string {
  return (
    `${brandPrefix(params.businessName)}: ${params.serviceName} redeemed for ` +
    `${coinLabel(params.priceCoins)}. Balance: ${coinLabel(params.balanceAfter)}.`
  );
}

// ---------------------------------------------------------------------------
// Expiry / campaign / payments
// ---------------------------------------------------------------------------

export function formatCoinsExpiringSms(params: {
  businessName?: string | null;
  expiringSoon: number;
  expiryDate: string;
}): string {
  const verb = params.expiringSoon === 1 ? 'expires' : 'expire';
  return (
    `${brandPrefix(params.businessName)}: ${coinLabel(params.expiringSoon)} ` +
    `${verb} on ${params.expiryDate}. Visit us to use them.`
  );
}

export function formatCampaignSms(params: {
  businessName?: string | null;
  config?: SmsTemplateConfig;
}): string {
  const cfg = params.config ?? smsTemplateConfig();
  return (
    `${brandPrefix(params.businessName)}: A new bonus campaign is live.` +
    optionalPhrase('Opt out: ', cfg.supportPhone)
  );
}

export function formatPaymentRewardSms(params: {
  coinsAwarded: number;
  providerName: string;
  balanceAfter: number;
}): string {
  return (
    `WAFA: +${coinLabel(params.coinsAwarded)} from ${params.providerName}. ` +
    `Balance: ${params.balanceAfter}.`
  );
}

// ---------------------------------------------------------------------------
// Cards / transfers
// ---------------------------------------------------------------------------

export function formatCardAssignedSms(params: {
  businessName?: string | null;
  cardCode: string;
  coinsLoaded: number;
  walletBalance: number;
}): string {
  const prefix = brandPrefix(params.businessName);
  if (params.coinsLoaded > 0) {
    return (
      `${prefix}: Your card (${params.cardCode}) is active with ` +
      `+${coinLabel(params.coinsLoaded)}. Balance: ${coinLabel(params.walletBalance)}.`
    );
  }
  return `${prefix}: Your loyalty card (${params.cardCode}) is now active.`;
}

export function formatTransferReceivedSms(params: {
  businessName?: string | null;
  senderDisplayName: string;
  coins: number;
  balanceAfter: number;
}): string {
  return (
    `${brandPrefix(params.businessName)}: ${params.senderDisplayName} sent you ` +
    `${coinLabel(params.coins)}. Balance: ${params.balanceAfter}.`
  );
}
