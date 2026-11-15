import { createClient } from '@supabase/supabase-js';
import { isConfigured, supabaseAnonKey, supabaseUrl } from './shared/lib/config';

/**
 * The Web App's Trace client. Same Supabase project, same Google sign-in and the same row-level
 * security as the phone app and the extension. The session (Trace's own tokens, never Google's)
 * stays in this site's storage; Gmail tokens never leave the backend.
 *
 * PKCE: Google returns to this site with a one-time `?code=`, which supabase-js exchanges on load
 * (detectSessionInUrl). No token is ever put in a link.
 */
export const supabase = isConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        flowType: 'pkce',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

/** Postgres "function does not exist": the backend is older than this call. */
export const MISSING_FUNCTION = 'PGRST202';
