// Vite and Vitest config for the Trisco React frontend.
// `test` is ignored by `vite build`. jsdom plus the setup file gives component
// tests a document and the jest-dom matchers.
// Affects: frontend/package.json ("test" script) and frontend/src/test/setup.ts.
// https://vite.dev/config/

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
})
