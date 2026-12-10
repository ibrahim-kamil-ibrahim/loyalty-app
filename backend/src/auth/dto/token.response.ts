import { ApiProperty } from '@nestjs/swagger';
import type { UserResponse } from './user.response.js';

/** What every sign-in path returns: a token pair plus the profile. */
export class TokenResponse {
  @ApiProperty() accessToken!: string;
  @ApiProperty() refreshToken!: string;
  @ApiProperty({ description: 'Access-token lifetime in seconds.' }) expiresIn!: number;
  @ApiProperty({ enum: ['Bearer'] }) tokenType!: 'Bearer';
  @ApiProperty({ type: Object }) user!: UserResponse;
}

/** POST /auth/otp/request — always the same answer, whatever the phone is. */
export class OtpRequestedResponse {
  @ApiProperty({ description: 'Always true; never reveals whether the phone exists.' })
  sent!: true;
}
