import { ApiProperty } from '@nestjs/swagger';

export class ClientQrResponse {
  @ApiProperty({ description: 'Signed JWT to render as a QR code.' })
  token!: string;

  @ApiProperty({ example: 120, description: 'Lifetime in seconds.' })
  expiresIn!: number;

  @ApiProperty({ example: '2026-12-10T06:02:00.000Z' })
  expiresAt!: string;
}

export class EarnResponse {
  @ApiProperty() transactionId!: string;
  @ApiProperty({ example: 2, description: 'Coins actually awarded (after multiplier + caps).' })
  coins!: number;
  @ApiProperty({ example: '250.00' }) amountEtb!: string;
  @ApiProperty({ example: '1.50', description: 'Campaign or coin-rule multiplier applied.' })
  multiplier!: string;
  @ApiProperty({ example: 32, description: 'Cached wallet balance after the earn.' })
  balanceAfter!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'maxCoinsPerTransaction',
    description:
      'Name of the last limit that reduced this award; null when uncapped.',
  })
  cappedBy!: string | null;
  @ApiProperty({ enum: ['EARN_VELOCITY', 'HIGH_EARN_AMOUNT'], isArray: true, example: [] })
  fraudFlags!: string[];
  @ApiProperty({
    example: false,
    description: 'True when this earn unlocked redeeming for the customer wallet.',
  })
  activatedNow!: boolean;
  @ApiProperty({
    nullable: true,
    description: 'Scanned/manual payment linked to this staff earn after owner approval.',
  })
  linkedPaymentId?: string | null;
}

export class RedemptionRequestResponse {
  @ApiProperty() redemptionId!: string;
  @ApiProperty({ example: 'K7M2PQX4TA' }) code!: string;
  @ApiProperty() expiresAt!: string;
  @ApiProperty() serviceId!: string;
  @ApiProperty({ example: 'Standard Room Night' }) serviceName!: string;
  @ApiProperty({ example: 25, description: 'Price snapshot at request time.' }) priceCoins!: number;
  @ApiProperty({ example: 30, description: 'Balance at request time (not yet deducted).' })
  balance!: number;
}

export class RedemptionConfirmResponse {
  @ApiProperty() redemptionId!: string;
  @ApiProperty() transactionId!: string;
  @ApiProperty({ example: -25, description: 'Signed coins (negative for a redeem).' })
  coins!: number;
  @ApiProperty({ example: 'Standard Room Night' }) serviceName!: string;
  @ApiProperty({ example: 5, description: 'Cached wallet balance after the deduction.' })
  balanceAfter!: number;
  @ApiProperty() confirmedAt!: string;
}

export class PhoneRedemptionOtpResponse {
  @ApiProperty() sent!: boolean;
  @ApiProperty() expiresInSeconds!: number;
}

export class ExpirySummaryResponse {
  @ApiProperty({ example: 12 }) expiredCoins!: number;
  @ApiProperty({ example: 3 }) walletsTouched!: number;
}

export class IdempotentResponse {
  @ApiProperty({ description: 'True when this is a replay of an earlier request.' })
  replayed!: boolean;
}
