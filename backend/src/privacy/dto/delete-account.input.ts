import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

/** POST /me/delete */
export class DeleteAccountInput {
  @ApiProperty({ enum: ['DELETE'], example: 'DELETE', description: 'Typed confirmation.' })
  @IsIn(['DELETE'])
  confirmation!: 'DELETE';

  @ApiPropertyOptional({
    description: 'Required when the account has a password (owner / super admin).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  password?: string;
}
