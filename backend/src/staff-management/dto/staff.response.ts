import { ApiProperty } from '@nestjs/swagger';
import type { Language, StaffStatus, UserStatus } from '../../generated/prisma/client.js';

export class StaffUserSummary {
  @ApiProperty() id!: string;
  @ApiProperty() phone!: string;
  @ApiProperty({ nullable: true }) email!: string | null;
  @ApiProperty({ enum: ['EN', 'AM', 'OM', 'SO'] }) language!: Language;
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] }) status!: UserStatus;
}

export class StaffResponse {
  @ApiProperty() id!: string;
  @ApiProperty() businessId!: string;
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] }) status!: StaffStatus;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: StaffUserSummary }) user!: StaffUserSummary;
}

export class CreatedStaffResponse extends StaffResponse {
  @ApiProperty({
    description:
      'One-time temporary password (Argon2id-hashed at rest). Show it once; staff sign in with phone + password.',
  })
  temporaryPassword!: string;
}
