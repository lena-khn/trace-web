/** Public Supabase settings, baked in at build time from .env (see .env.example). */
export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
export const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

export const isConfigured = supabaseUrl !== '' && supabaseAnonKey !== '';
