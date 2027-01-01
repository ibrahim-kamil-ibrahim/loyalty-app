/**
 * Server-side registry of payment providers accepted by Smart Payment Rewards.
 *
 * The mobile app owns SMS parsing (one parser per provider, tested against
 * fixtures). The backend independently validates that the provider id is known,
 * that the sender id matches a trusted alias for that provider, and applies the
 * business coin rules before any coin moves. A provider is listed here only
 * when a mobile parser exists for it.
 */
export type PaymentProviderDef = {
  id: string;
  name: string;
  kind: 'bank' | 'wallet';
  /** Case-insensitive alias fragments matched against the SMS sender id. */
  senderAliases: string[];
};

export const PAYMENT_PROVIDERS: readonly PaymentProviderDef[] = [
  { id: 'telebirr', name: 'Telebirr', kind: 'wallet', senderAliases: ['telebirr', '127'] },
  { id: 'ebirr', name: 'Ebirr', kind: 'wallet', senderAliases: ['ebirr', 'e-birr', 'kaafi'] },
  { id: 'cbe', name: 'Commercial Bank of Ethiopia', kind: 'bank', senderAliases: ['cbe', 'commercial bank'] },
  { id: 'awash', name: 'Awash Bank', kind: 'bank', senderAliases: ['awash'] },
  { id: 'dashen', name: 'Dashen Bank', kind: 'bank', senderAliases: ['dashen'] },
  { id: 'boa', name: 'Bank of Abyssinia', kind: 'bank', senderAliases: ['abyssinia', 'boa'] },
  { id: 'wegagen', name: 'Wegagen Bank', kind: 'bank', senderAliases: ['wegagen'] },
  { id: 'zemen', name: 'Zemen Bank', kind: 'bank', senderAliases: ['zemen'] },
  { id: 'hibret', name: 'Hibret Bank', kind: 'bank', senderAliases: ['hibret', 'united bank'] },
  { id: 'bunna', name: 'Bunna Bank', kind: 'bank', senderAliases: ['bunna'] },
  { id: 'berhan', name: 'Berhan Bank', kind: 'bank', senderAliases: ['berhan'] },
  { id: 'coop_oromia', name: 'Cooperative Bank of Oromia', kind: 'bank', senderAliases: ['coop', 'oromia', 'cbo'] },
  { id: 'enat', name: 'Enat Bank', kind: 'bank', senderAliases: ['enat'] },
  { id: 'ahadu', name: 'Ahadu Bank', kind: 'bank', senderAliases: ['ahadu'] },
  { id: 'coopay', name: 'Coopay', kind: 'wallet', senderAliases: ['coopay'] },
  { id: 'siinqee', name: 'Siinqee', kind: 'wallet', senderAliases: ['siinqee'] },
  { id: 'zamzam', name: 'ZamZam Bank', kind: 'bank', senderAliases: ['zamzam', 'zam zam'] },
] as const;

const BY_ID = new Map(PAYMENT_PROVIDERS.map((provider) => [provider.id, provider]));

export function findPaymentProvider(id: string): PaymentProviderDef | undefined {
  return BY_ID.get(id.trim().toLowerCase());
}

/**
 * Rail families that share transaction references/receipts but retain their
 * actual provider id as the source of truth. EBirr and COOPay are the same
 * underlying EBirr rail family with distinct provider ids/aliases.
 */
export function providerFamily(providerId: string): string {
  const normalized = providerId.trim().toLowerCase();
  return normalized === 'coopay' ? 'ebirr' : normalized;
}

/** All provider ids belonging to the same reference/reconciliation family. */
export function providerFamilyIds(providerId: string): string[] {
  const family = providerFamily(providerId);
  return family === 'ebirr' ? ['ebirr', 'coopay'] : [family];
}

export function isSameProviderFamily(a: string, b: string): boolean {
  return providerFamily(a) === providerFamily(b);
}

/** A sender id is trusted for a provider when it contains one of its aliases. */
export function isTrustedSender(provider: PaymentProviderDef, senderId: string): boolean {
  const normalized = senderId.trim().toLowerCase();
  if (!normalized) return false;
  return provider.senderAliases.some((alias) => normalized.includes(alias.toLowerCase()));
}
