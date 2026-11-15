/**
 * In the Chrome extension this file holds a client that keeps the session in chrome.storage.
 * In the Web App the shared data code uses the site's own client (session in this site's storage).
 * Same Supabase project, same row-level security.
 */
export { supabase, MISSING_FUNCTION } from '../../supabase';
