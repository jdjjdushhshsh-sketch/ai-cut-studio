/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_AI_PROVIDER_URL?: string;
  readonly VITE_RENDER_SERVER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}