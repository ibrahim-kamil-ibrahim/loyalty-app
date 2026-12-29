/**
 * Official provider verification adapter seam for Smart Payment Rewards.
 *
 * A scan/OCR/reference is untrusted evidence. Only a verified official provider
 * source may verify it server-side. No fake URLs or guessed provider APIs are
 * registered here; providers without a verified source stay disabled and fall
 * back to trusted SMS or explicit owner approval.
 */
export type OfficialVerificationInput = {
  providerId: string;
  transactionRef: string;
  amountEtb: string;
  transactionAt: Date;
  receiverAccount?: string | null;
};

export type OfficialVerificationResult =
  | { verified: true; source: string }
  | { verified: false; reason: string };

export interface PaymentVerificationAdapter {
  readonly providerId: string;
  readonly enabled: boolean;
  verify(input: OfficialVerificationInput): Promise<OfficialVerificationResult>;
}

export class PaymentVerificationRegistry {
  private readonly adapters = new Map<string, PaymentVerificationAdapter>();

  register(adapter: PaymentVerificationAdapter): void {
    this.adapters.set(adapter.providerId.toLowerCase(), adapter);
  }

  /** Returns null when no verified official adapter is enabled for a provider. */
  async verifyIfEnabled(
    input: OfficialVerificationInput,
  ): Promise<OfficialVerificationResult | null> {
    const adapter = this.adapters.get(input.providerId.toLowerCase());
    if (!adapter || !adapter.enabled) return null;
    return adapter.verify(input);
  }

  list(): Array<{ providerId: string; enabled: boolean }> {
    return [...this.adapters.values()].map((adapter) => ({
      providerId: adapter.providerId,
      enabled: adapter.enabled,
    }));
  }
}

/** Default registry: intentionally empty/disabled in this version. */
export const paymentVerificationRegistry = new PaymentVerificationRegistry();
