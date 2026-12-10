import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsEnum, IsOptional, Matches } from 'class-validator';
import { Language, StaffStatus } from '../../generated/prisma/client.js';

/** POST /businesses/:businessId/staff */
export class CreateStaffInput {
  @ApiProperty({ example: '+251911123456' })
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an E.164 Ethiopian number, e.g. +251911123456',
  })
  phone!: string;

  @ApiPropertyOptional({ example: 'selam@historyhotel.et' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ enum: Language, default: Language.EN })
  @IsOptional()
  @IsEnum(Language)
  language?: Language;
}

/** PATCH /businesses/:businessId/staff/:staffId */
export class UpdateStaffStatusInput {
  @ApiProperty({ enum: StaffStatus })
  @IsEnum(StaffStatus)
  status!: StaffStatus;
}
