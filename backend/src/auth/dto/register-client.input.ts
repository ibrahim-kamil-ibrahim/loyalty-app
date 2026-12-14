import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Equals, IsBoolean, IsEmail, IsEnum, IsOptional, IsString, Length, Matches } from 'class-validator';
import { normalizeEthiopianPhone } from '../../common/phone.js';
import { Language } from '../../generated/prisma/client.js';

/**
 * POST /auth/register — self-service sign-up.
 *
 * The role is always `CLIENT`: a request body can never mint an owner or admin
 * account (CLAUDE.md: never trust client-supplied roles).
 */
export class RegisterClientInput {
  @ApiProperty({ example: 'Selam Tesfaye', description: 'Name shown in the app.', maxLength: 120 })
  @IsString()
  @Length(2, 120)
  fullName!: string;

  @ApiProperty({ example: '+251911123456', description: 'E.164 Ethiopian mobile number.' })
  @Transform(({ value }) => normalizeEthiopianPhone(value))
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911123456 or 0911123456',
  })
  phone!: string;

  @ApiProperty({ example: '123456', description: 'Exactly six digits.' })
  @Matches(/^\d{6}$/, { message: 'password must be exactly 6 digits' })
  password!: string;

  @ApiPropertyOptional({ enum: Language, description: 'Defaults to EN.' })
  @IsOptional()
  @IsEnum(Language)
  language?: Language;

  @ApiPropertyOptional({ example: 'client@example.com' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({
    description: 'The user accepted the Terms of Use and Privacy Policy.',
    example: true,
  })
  @IsBoolean()
  @Equals(true, { message: 'acceptedTerms must be true' })
  acceptedTerms!: boolean;
}
