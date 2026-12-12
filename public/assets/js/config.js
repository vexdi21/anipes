// Runtime configuration for the static (GitHub Pages) build.
//
// The publishable key is safe in a browser: every table is protected by RLS
// and the daily puzzle answers live behind security-definer functions.
// STREAM_PROXY points at the Supabase Edge Function that relays HLS, because
// the AniLibria CDN refuses requests that carry an Origin header.

export const SUPABASE_URL = 'https://wfcrovirmariciizosxq.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_TVie1StHxHWvCxHaetAFdA_hbTez60S';

// Supabase Edge Function that relays HLS, because the AniLibria CDN refuses
// requests that carry a browser Origin header. Deploy it before the first push:
//   supabase functions deploy stream --no-verify-jwt
export const STREAM_PROXY = 'https://wfcrovirmariciizosxq.supabase.co/functions/v1/stream';

// Edge Function that finds the other dubbings (AnimeGO → Kodik / AniBoom) and
// returns their streams already wrapped in STREAM_PROXY. Without it only
// AniLibria exists in the cloud build.
//   supabase functions deploy dubs --no-verify-jwt
export const DUBS_PROXY = 'https://wfcrovirmariciizosxq.supabase.co/functions/v1/dubs';

export const VERSION = '20261212-28';
