import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {
    build: {
      externalizeDeps: false,
      rollupOptions: {
        input: { index: 'src/main/index.ts', 'powersync-worker': 'src/main/powersync-worker.ts' },
        // The SDK imports this optional driver lazily; Steady uses node:sqlite.
        external: ['better-sqlite3'],
      },
    },
  },
  preload: { build: { externalizeDeps: false } },
  renderer: {
    plugins: [tailwindcss()],
    build: { minify: true },
    resolve: { alias: { '@': fileURLToPath(new URL('./src/renderer/src', import.meta.url)) } },
    server: { host: '127.0.0.1' },
  },
})
