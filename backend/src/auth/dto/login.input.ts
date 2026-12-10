import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

/** POST /auth/login — password sign-in for OWNER and SUPER_ADMIN only. */
export class LoginInput {
  @ApiProperty({ example: 'owner@historyhotel.et' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: '********', minLength: 8, maxLength: 128 })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}
