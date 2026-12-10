import { defineConfig } from 'vitest/config'

// Without a sync service PowerSync holds the upload lock for its 5 s retry delay
// after a failed checkpoint request, so an upload can start up to 5 s late.
export default defineConfig({ test: { testTimeout: 20_000 } })
