import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsEnum, IsOptional, Matches } from 'class-validator';
import { normalizeEthiopianPhone } from '../../common/phone.js';
import { Language, StaffStatus } from '../../generated/prisma/client.js';

/** POST /businesses/:businessId/staff */
export class CreateStaffInput {
  @ApiProperty({
    example: '+251911123456',
    description: 'E.164, or a local form such as 0911123456 / 911123456.',
  })
  @Transform(({ value }) => normalizeEthiopianPhone(value))
  @Matches(/^\+251[1-9]\d{8}$/, {
    message: 'phone must be an Ethiopian number, e.g. +251911123456 or 0911123456',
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
