import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';

/** POST /auth/otp/request — send a login code to a phone number. */
export class RequestOtpInput {
  @ApiProperty({ example: '+251911123456' })
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an E.164 Ethiopian number, e.g. +251911123456',
  })
  phone!: string;
}
