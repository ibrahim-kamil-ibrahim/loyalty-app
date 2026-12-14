import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { normalizeEthiopianPhone } from '../../common/phone.js';

/**
 * POST /auth/login — password sign-in.
 *
 * Mobile clients and staff send `phone`; the web owner/admin portals send
 * `email`. Exactly one of the two is required. The password is at least six
 * characters: mobile sign-ups use a six-digit password, while owner/admin and
 * staff temporary passwords are longer.
 */
export class LoginInput {
  @ApiPropertyOptional({ example: 'owner@historyhotel.et' })
  @ValidateIf((input: LoginInput) => !input.phone)
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: '+251911000003', description: 'E.164 Ethiopian number.' })
  @Transform(({ value }) =>
    typeof value === 'string' && value.length > 0 ? normalizeEthiopianPhone(value) : value,
  )
  @ValidateIf((input: LoginInput) => !input.email)
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911123456 or 0911123456',
  })
  phone?: string;

  @ApiProperty({ example: '********', minLength: 6, maxLength: 128 })
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password!: string;
}
