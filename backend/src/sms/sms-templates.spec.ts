import { describe, expect, it } from 'vitest';
import {
  coinLabel,
  formatCampaignSms,
  formatCardAssignedSms,
  formatCoinsExpiringSms,
  formatExistingCustomerSms,
  formatLoginOtpSms,
  formatNewUnclaimedCustomerSms,
  formatOwnerAddedCustomerSms,
  formatPaymentRewardSms,
  formatRedeemOtpSms,
  formatRedemptionSuccessSms,
  formatTransferReceivedSms,
  smsTemplateConfig,
} from './sms-templates.js';

const EMPTY_ENV = {} as NodeJS.ProcessEnv;
const FULL_ENV = {
  WAFA_APP_LINK: 'https://example.et/wafa-app',
  WAFA_TERMS_LINK: 'https://example.et/terms',
  WAFA_SUPPORT_PHONE: '+251911000000',
} as NodeJS.ProcessEnv;

describe('WAFA SMS templates', () => {
  it('renders login OTP in the new WAFA format', () => {
    expect(formatLoginOtpSms({ code: '123456', minutes: 5 })).toBe(
      'WAFA: Your verification code is 123456. Valid for 5 minutes. Do not share it.',
    );
  });

  it('renders redeem OTP with business, service, exact coins and minutes', () => {
    expect(
      formatRedeemOtpSms({
        businessName: 'History Hotel',
        code: '654321',
        priceCoins: 25,
        serviceName: 'Standard Room Night',
        minutes: 5,
      }),
    ).toBe(
      'History Hotel: Code 654321 redeems 25 coins for Standard Room Night. Give it to staff only if you agree. Valid 5 min.',
    );
    expect(
      formatRedeemOtpSms({
        businessName: 'History Hotel',
        code: '654321',
        priceCoins: 1,
        serviceName: 'Coffee',
        minutes: 5,
      }),
    ).toContain('redeems 1 coin for Coffee');
  });

  it('renders new unclaimed customer SMS with optional configured phrases', () => {
    expect(
      formatNewUnclaimedCustomerSms({
        businessName: 'History Hotel',
        coins: 5,
        config: smsTemplateConfig(FULL_ENV),
      }),
    ).toBe(
      'History Hotel: Welcome! You earned 5 coins. Get the WAFA app: https://example.et/wafa-app Terms: https://example.et/terms Opt out: +251911000000',
    );

    expect(
      formatNewUnclaimedCustomerSms({
        businessName: 'History Hotel',
        coins: 1,
        config: smsTemplateConfig(EMPTY_ENV),
      }),
    ).toBe('History Hotel: Welcome! You earned 1 coin.');

    expect(
      formatNewUnclaimedCustomerSms({
        businessName: 'History Hotel',
        coins: 2,
        config: smsTemplateConfig({
          WAFA_APP_LINK: 'https://example.et/app',
        } as NodeJS.ProcessEnv),
      }),
    ).toBe('History Hotel: Welcome! You earned 2 coins. Get the WAFA app: https://example.et/app');

    expect(
      formatNewUnclaimedCustomerSms({
        businessName: 'History Hotel',
        coins: 2,
        config: smsTemplateConfig({
          WAFA_TERMS_LINK: 'https://example.et/terms',
          WAFA_SUPPORT_PHONE: '+251911000000',
        } as NodeJS.ProcessEnv),
      }),
    ).toBe('History Hotel: Welcome! You earned 2 coins. Terms: https://example.et/terms Opt out: +251911000000');
  });

  it('renders existing customer/earned SMS with coin grammar and optional opt out', () => {
    expect(
      formatExistingCustomerSms({
        businessName: 'History Hotel',
        coins: 1,
        balanceAfter: 1,
        config: smsTemplateConfig(FULL_ENV),
      }),
    ).toBe('History Hotel: +1 coin. Balance: 1. Opt out: +251911000000');
    expect(
      formatExistingCustomerSms({
        businessName: 'History Hotel',
        coins: 20,
        balanceAfter: 40,
        config: smsTemplateConfig(EMPTY_ENV),
      }),
    ).toBe('History Hotel: +20 coins. Balance: 40.');
  });

  it('renders owner-added customer SMS with and without coins', () => {
    expect(
      formatOwnerAddedCustomerSms({
        businessName: 'History Hotel',
        customerCode: 'HH-AA001',
        coins: 10,
        config: smsTemplateConfig(FULL_ENV),
      }),
    ).toBe(
      'History Hotel: Welcome! Your Customer ID is HH-AA001 with 10 coins waiting. Get the WAFA app: https://example.et/wafa-app Opt out: +251911000000',
    );
    expect(
      formatOwnerAddedCustomerSms({
        businessName: 'History Hotel',
        customerCode: 'HH-AA002',
        coins: 0,
        config: smsTemplateConfig(EMPTY_ENV),
      }),
    ).toBe('History Hotel: Welcome! Your Customer ID is HH-AA002.');
  });

  it('renders redemption SMS', () => {
    expect(
      formatRedemptionSuccessSms({
        businessName: 'History Hotel',
        serviceName: 'Coffee',
        priceCoins: 1,
        balanceAfter: 1,
      }),
    ).toBe('History Hotel: Coffee redeemed for 1 coin. Balance: 1 coin.');
    expect(
      formatRedemptionSuccessSms({
        businessName: 'History Hotel',
        serviceName: 'Room',
        priceCoins: 25,
        balanceAfter: 75,
      }),
    ).toBe('History Hotel: Room redeemed for 25 coins. Balance: 75 coins.');
  });

  it('renders expiry SMS with singular/plural verb and date', () => {
    expect(
      formatCoinsExpiringSms({
        businessName: 'History Hotel',
        expiringSoon: 1,
        expiryDate: '2027-01-04',
      }),
    ).toBe('History Hotel: 1 coin expires on 2027-01-04. Visit us to use them.');
    expect(
      formatCoinsExpiringSms({
        businessName: 'History Hotel',
        expiringSoon: 3,
        expiryDate: '2027-01-04',
      }),
    ).toBe('History Hotel: 3 coins expire on 2027-01-04. Visit us to use them.');
  });

  it('renders campaign and payment reward SMS', () => {
    expect(
      formatCampaignSms({
        businessName: 'History Hotel',
        config: smsTemplateConfig(FULL_ENV),
      }),
    ).toBe('History Hotel: A new bonus campaign is live. Opt out: +251911000000');
    expect(formatCampaignSms({ businessName: 'History Hotel', config: {} })).toBe(
      'History Hotel: A new bonus campaign is live.',
    );
    expect(
      formatPaymentRewardSms({
        coinsAwarded: 5,
        providerName: 'Telebirr',
        balanceAfter: 15,
      }),
    ).toBe('WAFA: +5 coins from Telebirr. Balance: 15.');
    expect(
      formatPaymentRewardSms({
        coinsAwarded: 1,
        providerName: 'Telebirr',
        balanceAfter: 1,
      }),
    ).toBe('WAFA: +1 coin from Telebirr. Balance: 1.');
  });

  it('renders card assignment and transfer SMS with exact coin grammar', () => {
    expect(
      formatCardAssignedSms({
        businessName: 'History Hotel',
        cardCode: 'LC-1111-2222',
        coinsLoaded: 1,
        walletBalance: 1,
      }),
    ).toBe('History Hotel: Your card (LC-1111-2222) is active with +1 coin. Balance: 1 coin.');
    expect(
      formatCardAssignedSms({
        businessName: 'History Hotel',
        cardCode: 'LC-1111-2222',
        coinsLoaded: 100,
        walletBalance: 100,
      }),
    ).toBe('History Hotel: Your card (LC-1111-2222) is active with +100 coins. Balance: 100 coins.');
    expect(
      formatCardAssignedSms({
        businessName: 'History Hotel',
        cardCode: 'LC-1111-2222',
        coinsLoaded: 0,
        walletBalance: 0,
      }),
    ).toBe('History Hotel: Your loyalty card (LC-1111-2222) is now active.');
    expect(
      formatTransferReceivedSms({
        businessName: 'History Hotel',
        senderDisplayName: 'Selam Tesfaye',
        coins: 1,
        balanceAfter: 1,
      }),
    ).toBe('History Hotel: Selam Tesfaye sent you 1 coin. Balance: 1.');
  });

  it('reads configurable variables only from env and treats blanks as missing', () => {
    expect(smsTemplateConfig(EMPTY_ENV)).toEqual({
      appLink: undefined,
      termsLink: undefined,
      supportPhone: undefined,
    });
    expect(
      smsTemplateConfig({
        WAFA_APP_LINK: '  ',
        WAFA_TERMS_LINK: ' https://example.et/terms ',
        WAFA_SUPPORT_PHONE: '',
      } as NodeJS.ProcessEnv),
    ).toEqual({
      appLink: undefined,
      termsLink: 'https://example.et/terms',
      supportPhone: undefined,
    });
  });

  it('uses correct coin words', () => {
    expect(coinLabel(1)).toBe('1 coin');
    expect(coinLabel(0)).toBe('0 coins');
    expect(coinLabel(2)).toBe('2 coins');
  });

  it('keeps representative messages under 160 characters when optional data fits', () => {
    const samples = [
      formatLoginOtpSms({ code: '123456', minutes: 5 }),
      formatNewUnclaimedCustomerSms({
        businessName: 'History Hotel',
        coins: 20,
        config: smsTemplateConfig(FULL_ENV),
      }),
      formatExistingCustomerSms({
        businessName: 'History Hotel',
        coins: 20,
        balanceAfter: 120,
        config: smsTemplateConfig(FULL_ENV),
      }),
      formatPaymentRewardSms({ coinsAwarded: 20, providerName: 'Telebirr', balanceAfter: 120 }),
      formatTransferReceivedSms({
        businessName: 'History Hotel',
        senderDisplayName: 'Selam Tesfaye',
        coins: 20,
        balanceAfter: 120,
      }),
    ];
    for (const sample of samples) {
      expect(sample.length).toBeLessThanOrEqual(160);
    }
  });
});
