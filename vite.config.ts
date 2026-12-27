import { cloudflare } from '@cloudflare/vite-plugin'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), cloudflare({ viteEnvironment: { name: 'worker' } })],
  environments: {
    worker: { build: { sourcemap: true } },
  },
  build: {
    // heic-to ships a large libheif decoder, but it is lazy-loaded only when a
    // HEIC/HEIF photo actually needs conversion.
    chunkSizeWarningLimit: 3500,
  },
})
