// Vercel entry point for the stream relay. The relay is
// supabase/functions/stream/index.ts, unchanged: it rewrites playlists and
// forwards byte ranges so the video element never talks to a CDN that refuses
// the browser's Origin.

import type { IncomingMessage, ServerResponse } from 'node:http';

import { handle } from '../supabase/functions/stream/index.ts';
import { sendWebResponse, toWebRequest } from '../server/vercel-adapter.ts';

// Sixty seconds is the Hobby ceiling. Only playlist requests come close: the
// body is streamed, so a two hour film does not hold the function open.
export const maxDuration = 60;

export default async function stream(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  await sendWebResponse(await handle(await toWebRequest(request)), response);
}
