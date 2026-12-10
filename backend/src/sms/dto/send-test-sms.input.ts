import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

/** POST /sms/test */
export class SendTestSmsInput {
  @ApiProperty({ example: '+251911000011' })
  @IsString()
  @Length(9, 25)
  phone!: string;

  @ApiPropertyOptional({ example: 'Loyalty SMS test', maxLength: 600 })
  @IsOptional()
  @IsString()
  @MaxLength(600)
  message?: string;
}
