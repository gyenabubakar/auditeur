import { APIError, createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import * as v from 'valibot';
import { AuditPermissionError, AuditValidationError } from '~/errors.ts';
import type { AuthorizeRequest } from '~/query/index.ts';
import { originOf, sessionActor, tenantOf, userRef } from './record.ts';
import type { AuditeurPluginOptions, Ctx } from './record.ts';

const query = v.optional(
  v.object({
    cursor: v.optional(v.string()),
    limit: v.optional(v.union([v.number(), v.string()])),
    locale: v.optional(v.string()),
  }),
  {},
);

/**
 * `GET /auditeur/activity`: the signed-in person's own entries, newest first, as a page of
 * `audit.query()`. Everything about their account is found by `affectedUser`. It reads as the
 * signed-in actor, so `authorize` decides and the read is logged, as any read is.
 */
export function activityEndpoint<Tx>(options: AuditeurPluginOptions<Tx>) {
  return createAuthEndpoint(
    '/auditeur/activity',
    { method: 'GET', query, use: [sessionMiddleware] },
    async (endpoint) => {
      const ctx = endpoint as unknown as Ctx;
      const user = userRef(endpoint.context.session.user);
      const actor = (await sessionActor(ctx))!;
      const tenantId = await tenantOf(options.tenantId, { user, organizationId: null, ctx });
      const reader = options.audit.bind({ tenantId, actor, origin: originOf(ctx) ?? null });

      const { cursor, limit, locale } = endpoint.query;

      try {
        return endpoint.json(
          await reader.query({
            filter: { affectedUser: [user.id] },
            cursor: cursor ?? null,
            ...(limit === undefined ? {} : { limit: Number(limit) }),
            ...(locale === undefined ? {} : { locale }),
          }),
        );
      } catch (error) {
        if (error instanceof AuditPermissionError) {
          throw new APIError('FORBIDDEN', { message: error.message });
        }

        if (error instanceof AuditValidationError) {
          throw new APIError('BAD_REQUEST', { message: error.message });
        }

        throw error;
      }
    },
  );
}

/**
 * For your `authorize`: whether the reader asks only for entries about themselves, as
 * `/auditeur/activity` does. Allow such reads to let each person see their own activity.
 *
 * ```ts
 * authorize: (request) => readsOwnActivity(request) ? { allow: true } : yourRules(request),
 * ```
 */
export function readsOwnActivity(request: AuthorizeRequest): boolean {
  const actor = request.reader?.actor;
  let id: string | undefined;

  if (actor?.type === 'user') id = 'user' in actor ? actor.user.id : actor.id;
  else if (actor?.type === 'impersonation') id = actor.subject.id;

  const asked = request.filter.affectedUser;

  return (
    request.operation === 'query' &&
    id !== undefined &&
    asked !== undefined &&
    asked.length === 1 &&
    asked[0] === id
  );
}
