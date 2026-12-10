import { error } from '@sveltejs/kit';
import { ExportInput } from 'auditeur/schemas';
import { audit } from '#lib/server/audit/audit.ts';
import { signedInContext } from '#lib/server/audit/reader.ts';
import type { RequestEvent } from './$types';

const TYPES = { csv: 'text/csv; charset=utf-8', ndjson: 'application/x-ndjson' };

/**
 * The export, as a file. An endpoint, not a remote function: an export is a stream, and a
 * remote function returns its whole result at once.
 */
export async function POST(event: RequestEvent): Promise<Response> {
  const result = await ExportInput['~standard'].validate(await event.request.json());

  if (result.issues) error(400, result.issues[0]?.message ?? 'This export is not valid');

  // bind(), not context.run(): the stream is read after this handler returns, when an
  // async context would be gone.
  const stream = await audit.bind(signedInContext()).exportStream(result.value);

  return new Response(stream, { headers: { 'content-type': TYPES[result.value.format] } });
}
