import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

/** POST /auth/refresh — rotate a refresh token for a fresh pair. */
export class RefreshInput {
  @ApiProperty({ description: 'The opaque refresh token issued at login.' })
  @IsString()
  @MinLength(20)
  @MaxLength(512)
  refreshToken!: string;
}
