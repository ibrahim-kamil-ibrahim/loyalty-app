import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Equals, IsBoolean, IsEmail, IsEnum, IsOptional, Matches } from 'class-validator';
import { Language } from '../../generated/prisma/client.js';

/**
 * POST /auth/register — self-service sign-up.
 *
 * The role is always `CLIENT`: a request body can never mint an owner or admin
 * account (CLAUDE.md: never trust client-supplied roles).
 */
export class RegisterClientInput {
  @ApiProperty({ example: '+251911123456', description: 'E.164 Ethiopian mobile number.' })
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an E.164 Ethiopian number, e.g. +251911123456',
  })
  phone!: string;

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
