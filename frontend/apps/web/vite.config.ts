import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const proxy = {
  '/api/sso/': {
    target: process.env.STEADY_SSO_ORIGIN ?? 'http://127.0.0.1:8001',
    rewrite: (path: string) => path.replace(/^\/api\/sso/, ''),
  },
  '/api/focus/': {
    target: process.env.STEADY_FOCUS_ORIGIN ?? 'http://127.0.0.1:8002',
    rewrite: (path: string) => path.replace(/^\/api\/focus/, ''),
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { proxy },
  preview: { proxy },
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.ts'],
      reporter: ['text', 'html', 'cobertura'],
    },
  },
})
