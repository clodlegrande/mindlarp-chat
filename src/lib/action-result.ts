export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? { data?: undefined } : { data: T }))
  | { ok: false; error: string };

/**
 * An error whose message is safe to show to the end user. Anything else
 * (Postgres errors, provider errors, stack details) is logged server-side and
 * replaced with a generic message before leaving the server.
 */
export class PublicError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PublicError';
  }
}

export function isPublicError(error: unknown): error is Error {
  return error instanceof PublicError || (error instanceof Error && error.name === 'AccountError');
}

export function failure(error: unknown): ActionResult<never> {
  if (isPublicError(error)) {
    return { ok: false, error: error.message };
  }
  console.error('[server-action] unexpected error', error);
  return { ok: false, error: 'Something went wrong. Please try again.' };
}
