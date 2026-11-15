// The build settings this site reads (from .env, see .env.example). Public values only: they end
// up in the JavaScript every visitor downloads.
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_TRACE_APP_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

// Vite bundles the stylesheet; this tells TypeScript the import is intended.
declare module '*.css';
