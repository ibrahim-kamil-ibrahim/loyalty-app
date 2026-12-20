import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiAcceptedResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/public.decorator.js';
import { AuthService } from './auth.service.js';
import { LoginInput } from './dto/login.input.js';
import { RefreshInput } from './dto/refresh.input.js';
import { RegisterClientInput } from './dto/register-client.input.js';
import { RequestOtpInput } from './dto/request-otp.input.js';
import { OtpRequestedResponse, TokenResponse } from './dto/token.response.js';
import { UserResponse } from './dto/user.response.js';
import { VerifyOtpInput } from './dto/verify-otp.input.js';

/**
 * Authentication endpoints.
 *
 * Rate limits (per client IP, 60 s window): OTP request 5, OTP verify 10,
 * password login 10, register 5, refresh 30. Anything else falls back to the
 * global default of 100/min.
 */
@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: UserResponse, description: 'Client account created.' })
  register(@Body() input: RegisterClientInput): Promise<UserResponse> {
    return this.auth.registerClient(input);
  }

  @Post('otp/request')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiAcceptedResponse({ type: OtpRequestedResponse })
  requestOtp(@Body() input: RequestOtpInput): Promise<OtpRequestedResponse> {
    return this.auth.requestOtp(input.phone);
  }

  @Post('otp/verify')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TokenResponse })
  verifyOtp(@Body() input: VerifyOtpInput): Promise<TokenResponse> {
    return this.auth.verifyOtp(input.phone, input.code, input.acceptedTerms, input.language);
  }

  @Post('login')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TokenResponse, description: 'OWNER and SUPER_ADMIN only.' })
  login(@Body() input: LoginInput): Promise<TokenResponse> {
    return this.auth.login(input);
  }

  @Post('refresh')
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TokenResponse, description: 'Rotates the refresh token.' })
  refresh(@Body() input: RefreshInput): Promise<TokenResponse> {
    return this.auth.refresh(input.refreshToken);
  }
}
