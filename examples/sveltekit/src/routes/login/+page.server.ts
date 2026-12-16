import { fail, redirect } from '@sveltejs/kit';
import { isAPIError } from 'better-auth/api';
import { auth } from '#lib/server/auth.ts';
import type { Actions, RequestEvent } from './$types';

export function load(event: RequestEvent) {
  if (event.locals.member !== null) redirect(303, '/');
}

async function credentials(event: RequestEvent) {
  const form = await event.request.formData();

  return { email: String(form.get('email')), password: String(form.get('password')) };
}

/** Runs a better-auth call; its refusals become the form's message. */
async function attempt(call: () => Promise<unknown>) {
  try {
    await call();
  } catch (error) {
    if (isAPIError(error)) return fail(400, { message: error.message });

    throw error;
  }

  redirect(303, '/');
}

export const actions = {
  signIn: async (event) => {
    const { email, password } = await credentials(event);

    return attempt(() =>
      auth.api.signInEmail({ body: { email, password }, headers: event.request.headers }),
    );
  },
  signUp: async (event) => {
    const { email, password } = await credentials(event);

    return attempt(() =>
      auth.api.signUpEmail({
        // The name is the member's: the sign-up hook sets it.
        body: { email, password, name: email },
        headers: event.request.headers,
      }),
    );
  },
} satisfies Actions;
