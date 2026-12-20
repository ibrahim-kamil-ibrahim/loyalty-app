import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Stable error body (see CLAUDE.md §API): clients match on `code`, never on
 * `message`, so every locale can translate the same failure.
 */
export type ApiErrorBody = {
  statusCode: HttpStatus;
  error: string;
  code: string;
  message: string;
};

const REASON_PHRASES: Partial<Record<HttpStatus, string>> = {
  [HttpStatus.BAD_REQUEST]: 'Bad Request',
  [HttpStatus.UNAUTHORIZED]: 'Unauthorized',
  [HttpStatus.FORBIDDEN]: 'Forbidden',
  [HttpStatus.NOT_FOUND]: 'Not Found',
  [HttpStatus.CONFLICT]: 'Conflict',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'Unprocessable Entity',
  [HttpStatus.TOO_MANY_REQUESTS]: 'Too Many Requests',
};

/** Build the documented error envelope as a Nest `HttpException`. */
export function apiError(
  status: HttpStatus,
  code: string,
  message: string,
  extra?: Record<string, unknown>,
): HttpException {
  return new HttpException(
    {
      ...extra,
      statusCode: status,
      error: REASON_PHRASES[status] ?? 'Error',
      code,
      message,
    } satisfies ApiErrorBody & Record<string, unknown>,
    status,
  );
}
