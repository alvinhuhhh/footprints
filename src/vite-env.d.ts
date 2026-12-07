/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public base URL for the R2 bucket, e.g. https://pub-abc123.r2.dev */
  readonly VITE_R2_PUBLIC_URL?: string
  /** SHA-256 (hex) of the 4-digit app PIN */
  readonly VITE_APP_PIN_HASH?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
