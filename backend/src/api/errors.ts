import { z } from 'zod';
import { AppError } from '../domain/rules.js';

/** Converts anything thrown into a safe error. Internal details are logged, not returned. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof z.ZodError) {
    return new AppError('VALIDATION_ERROR', error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '), 400);
  }
  const status = (error as { status?: number })?.status;
  if (status && status < 500) return new AppError('BAD_REQUEST', 'Invalid request.', status);
  console.error('Unexpected error:', (error as Error)?.message);
  return new AppError('INTERNAL_ERROR', 'Something went wrong. Please try again.', 500);
}
