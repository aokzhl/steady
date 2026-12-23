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
  preload: {
    build: {
      externalizeDeps: false,
      // A sandboxed preload is one file: it cannot load what it shares with another one.
      isolatedEntries: true,
      rollupOptions: { input: { index: 'src/preload/index.ts', panel: 'src/preload/panel.ts' } },
    },
  },
  renderer: {
    plugins: [tailwindcss()],
    build: {
      minify: true,
      rollupOptions: {
        input: { index: 'src/renderer/index.html', panel: 'src/renderer/panel.html' },
      },
    },
    resolve: { alias: { '@': fileURLToPath(new URL('./src/renderer/src', import.meta.url)) } },
    server: { host: '127.0.0.1' },
  },
})
