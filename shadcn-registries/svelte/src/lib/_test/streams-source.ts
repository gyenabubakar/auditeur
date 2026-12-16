import { destinationFromSpec } from 'auditeur/destinations';
import { createTestAudit, FIXTURE_EVENTS, FIXTURE_TENANT } from 'auditeur/testing';
import type { AuditStreamsSource } from 'auditeur';

/**
 * A streams source over Auditeur's real stream management, in memory, in the browser. The
 * destinations are real too: a test sends to the URL given.
 */
export function streamsSource(): AuditStreamsSource {
  const audit = createTestAudit({ events: FIXTURE_EVENTS });
  const tenantId = FIXTURE_TENANT;

  return {
    list: () => audit.streams.list({ tenantId }),
    create: ({ destination, ...rest }) =>
      audit.streams.create({ tenantId, destination: destinationFromSpec(destination), ...rest }),
    update: (streamId, { destination, ...rest }) =>
      audit.streams.update({
        tenantId,
        streamId,
        ...rest,
        ...(destination === undefined ? {} : { destination: destinationFromSpec(destination) }),
      }),
    pause: async (streamId) => {
      await audit.streams.pause({ tenantId, streamId });
    },
    resume: async (streamId) => {
      await audit.streams.resume({ tenantId, streamId });
    },
    remove: (streamId) => audit.streams.delete({ tenantId, streamId }),
    test: (streamId) => audit.streams.test({ tenantId, streamId }),
  };
}
