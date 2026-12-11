import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';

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
  @ValidateIf((input: LoginInput) => !input.email)
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an E.164 Ethiopian number, e.g. +251911123456',
  })
  phone?: string;

  @ApiProperty({ example: '********', minLength: 6, maxLength: 128 })
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password!: string;
}
