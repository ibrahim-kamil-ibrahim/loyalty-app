import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Matches } from 'class-validator';
import { normalizeEthiopianPhone } from '../../common/phone.js';

/** POST /auth/otp/verify — exchange a valid code for a token pair. */
export class VerifyOtpInput {
  @ApiProperty({ example: '+251911123456' })
  @Transform(({ value }) => normalizeEthiopianPhone(value))
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911123456 or 0911123456',
  })
  phone!: string;

  @ApiProperty({ example: '483921', description: 'Six-digit code from the SMS.' })
  @Matches(/^\d{6}$/, { message: 'code must be exactly 6 digits' })
  code!: string;
}
