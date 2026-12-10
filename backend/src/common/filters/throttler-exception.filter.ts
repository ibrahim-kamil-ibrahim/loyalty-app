import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Response } from 'express';
import { apiError } from '../api-error.js';

/**
 * Turns the throttler's default 429 into the documented error envelope so
 * clients get a stable `code` to localize against, like every other failure.
 */
@Catch(ThrottlerException)
export class ThrottlerExceptionFilter implements ExceptionFilter {
  catch(_exception: ThrottlerException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const error = apiError(
      HttpStatus.TOO_MANY_REQUESTS,
      'RATE_LIMITED',
      'Too many requests. Try again later.',
    );

    response.status(HttpStatus.TOO_MANY_REQUESTS).json(error.getResponse());
  }
}
