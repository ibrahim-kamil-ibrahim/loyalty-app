import { HttpException } from '@nestjs/common';
import type { ApiErrorBody } from '../api-error.js';

/**
 * Assert that `action` throws the documented error envelope with this
 * status + stable `code` (the contract clients localize against).
 */
export async function expectApiError(
  action: () => unknown,
  statusCode: number,
  code: string,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    if (!(error instanceof HttpException)) {
      throw new Error(`expected an HttpException, got: ${String(error)}`);
    }

    expect(error.getStatus()).toBe(statusCode);

    const body = error.getResponse() as ApiErrorBody;
    expect(body.code).toBe(code);
    expect(body.statusCode).toBe(statusCode);
    return;
  }

  throw new Error(`expected error ${code} (${statusCode}), but nothing was thrown`);
}
