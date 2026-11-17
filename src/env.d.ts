// The build settings this site reads (from .env, see .env.example). Public values only: they end
// up in the JavaScript every visitor downloads.
interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** The Trace Chrome extension ID, for "Continue as" (src/extension.ts). Public. */
  readonly VITE_TRACE_EXTENSION_ID?: string;
  /** More Trace extension IDs, comma-separated, asked first (the Chrome Web Store ID). Public. */
  readonly VITE_TRACE_EXTENSION_IDS?: string;
  /** Trace's Gmail Connector OAuth client ID, for one-window "Continue with Google". Public. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** Paddle client-side token (test_… sandbox, live_… production); empty: no Buy now. Public. */
  readonly VITE_PADDLE_CLIENT_TOKEN?: string;
  /** 'production' for live payments; anything else uses Paddle's sandbox. */
  readonly VITE_PADDLE_ENV?: string;
  /** "lemonsqueezy": Buy now goes through Lemon Squeezy (functions/lemonsqueezy-checkout). */
  readonly VITE_BILLING_PROVIDER?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

// Vite bundles the stylesheet; this tells TypeScript the import is intended.
declare module '*.css';
