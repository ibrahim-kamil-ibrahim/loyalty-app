import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/** POST /auth/otp/verify — exchange a valid code for a token pair. */
export class VerifyOtpInput {
  @ApiProperty({ example: '+251911123456' })
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an E.164 Ethiopian number, e.g. +251911123456',
  })
  phone!: string;

  @ApiProperty({ example: '483921', description: 'Six-digit code from the SMS.' })
  @Matches(/^\d{6}$/, { message: 'code must be exactly 6 digits' })
  code!: string;
}
