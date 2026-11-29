export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INSUFFICIENT_WALLET'
  | 'UNAVAILABLE'
  | 'UNCONFIGURED'
  | 'PAYMENT_GATEWAY_ERROR'
  /** P9A — the listing's price/terms moved since the guest reviewed them. */
  | 'QUOTE_CHANGED'
  /** P9A — the room sold out before the payment session could hold it. */
  | 'SOLD_OUT'
  /** P9B — login needs the second factor. */
  | 'MFA_REQUIRED'
  /** P9B — the supplied TOTP code was wrong or already used. */
  | 'MFA_INVALID'
  /** P9B — shared rate limiter rejected the request. */
  | 'RATE_LIMITED';

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    status?: number,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
    this.status =
      status ??
      (code === 'VALIDATION_ERROR'
        ? 400
        : code === 'UNAUTHORIZED'
          ? 401
          : code === 'FORBIDDEN'
            ? 403
            : code === 'NOT_FOUND'
              ? 404
              : code === 'CONFLICT' ||
                  code === 'UNAVAILABLE' ||
                  code === 'QUOTE_CHANGED' ||
                  code === 'SOLD_OUT'
                ? 409
                : code === 'RATE_LIMITED'
                  ? 429
                : code === 'INSUFFICIENT_WALLET'
                  ? 402
                  : 500);
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}
