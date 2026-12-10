import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, Length } from 'class-validator';

/** POST /notifications/devices */
export class RegisterDeviceInput {
  @ApiProperty({ description: 'FCM registration token of this device.' })
  @IsString()
  @Length(20, 512)
  token!: string;

  @ApiProperty({ enum: ['android', 'ios'] })
  @IsIn(['android', 'ios'])
  platform!: 'android' | 'ios';
}

/** DELETE /notifications/devices */
export class UnregisterDeviceInput {
  @ApiProperty()
  @IsString()
  @Length(20, 512)
  token!: string;
}
