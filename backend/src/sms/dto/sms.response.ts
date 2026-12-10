import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { SmsSkipReason, SmsStatus } from '../sms.service.js';

export class SmsSendResponse {
  @ApiProperty({ enum: ['sent', 'skipped', 'failed'] })
  status!: SmsStatus;

  @ApiProperty({ example: 1, description: 'SMS chunks attempted.' })
  chunks!: number;

  @ApiPropertyOptional({ enum: ['disabled', 'missing-token', 'missing-sender', 'test-environment'] })
  reason?: SmsSkipReason;

  @ApiPropertyOptional({ example: 'GeezSMS failed (HTTP 422): The phone number format is invalid.' })
  error?: string;
}
