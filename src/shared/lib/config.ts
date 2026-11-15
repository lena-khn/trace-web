/** Public Supabase settings, baked in at build time from .env (see .env.example). */
export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
export const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

/** The Trace Web App, for "Open Full Dashboard". Empty: the button is hidden. */
export const traceAppUrl = (import.meta.env.VITE_TRACE_APP_URL ?? '').trim() || null;

export const isConfigured = supabaseUrl !== '' && supabaseAnonKey !== '';
