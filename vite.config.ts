import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // heic2any ships a large WASM decoder, but it is lazy-loaded only when a
    // HEIC/HEIF photo actually needs conversion.
    chunkSizeWarningLimit: 1500,
  },
})
