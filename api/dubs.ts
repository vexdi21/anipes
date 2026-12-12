// Vercel entry point for the dubbing resolver.
//
// The resolver itself is supabase/functions/dubs/index.ts: it is plain
// Request/Response code with no Supabase imports, so the same file serves the
// Edge Function and this route. Keeping one copy means a fix cannot land in one
// host and not the other.

import type { IncomingMessage, ServerResponse } from 'node:http';

import { handle } from '../supabase/functions/dubs/index.ts';
import { sendWebResponse, toWebRequest } from '../server/vercel-adapter.ts';

export const maxDuration = 60;

export default async function dubs(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  await sendWebResponse(await handle(await toWebRequest(request)), response);
}
