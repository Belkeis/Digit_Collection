/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** https://<project-ref>.supabase.co  (public) */
  readonly VITE_SUPABASE_URL?: string;
  /** Public anon / publishable key ONLY. Never put the service-role key in a VITE_ variable. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
