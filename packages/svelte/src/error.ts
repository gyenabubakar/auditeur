/** An `Error` with a message a person can read, also from SvelteKit's `HttpError`, which is not one. */
export function errorOf(error: unknown): Error {
  if (error instanceof Error) return error;

  const message = (error as { body?: { message?: unknown } } | null)?.body?.message;

  return new Error(typeof message === 'string' ? message : String(error));
}
