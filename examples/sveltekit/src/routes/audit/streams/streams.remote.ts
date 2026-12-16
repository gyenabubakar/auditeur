import { error } from '@sveltejs/kit';
import { AuditConfigError, AuditValidationError } from 'auditeur';
import { destinationFromSpec } from 'auditeur/destinations';
import { CreateStreamInput, StreamIdInput, UpdateStreamInput } from 'auditeur/schemas';
import { audit } from '#lib/server/audit/audit.ts';
import { signedInMember } from '#lib/server/audit/reader.ts';
import { contextOf } from '#lib/server/members.ts';
import { command } from '$app/server';

/**
 * Runs a stream action as the signed-in admin, so Auditeur logs it as theirs. A refused
 * setting, such as a private URL, goes back as a 400 with its message, for the form to show:
 * SvelteKit hides the message of any other error.
 */
async function asAdmin<T>(action: (tenantId: string) => Promise<T>): Promise<T> {
  const member = signedInMember();

  if (member.role !== 'admin') error(403, 'Only admins manage log streams');

  const context = contextOf(member);

  try {
    return await audit.context.run(context, () => action(context.tenantId));
  } catch (caught) {
    if (caught instanceof AuditValidationError || caught instanceof AuditConfigError) {
      error(400, caught.message);
    }

    throw caught;
  }
}

// Commands, not queries: the list is read again after every change, and a remote query
// would answer from its cache.
export const listStreams = command(() => asAdmin((tenantId) => audit.streams.list({ tenantId })));

export const createStream = command(CreateStreamInput, (input) => {
  const { destination, ...rest } = input;

  return asAdmin((tenantId) =>
    audit.streams.create({ tenantId, destination: destinationFromSpec(destination), ...rest }),
  );
});

export const updateStream = command(UpdateStreamInput, (input) => {
  const { id, destination, ...rest } = input;

  return asAdmin((tenantId) => {
    const changed =
      destination === undefined ? {} : { destination: destinationFromSpec(destination) };

    return audit.streams.update({ tenantId, streamId: id, ...rest, ...changed });
  });
});

export const pauseStream = command(StreamIdInput, (input) =>
  asAdmin(async (tenantId) => {
    await audit.streams.pause({ tenantId, streamId: input.id });
  }),
);

export const resumeStream = command(StreamIdInput, (input) =>
  asAdmin(async (tenantId) => {
    await audit.streams.resume({ tenantId, streamId: input.id });
  }),
);

export const removeStream = command(StreamIdInput, (input) =>
  asAdmin((tenantId) => audit.streams.delete({ tenantId, streamId: input.id })),
);

export const testStream = command(StreamIdInput, (input) =>
  asAdmin((tenantId) => audit.streams.test({ tenantId, streamId: input.id })),
);
