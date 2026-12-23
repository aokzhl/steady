import { defineConfig } from 'vitest/config'

// A space opened without `syncDelays` waits like the real one: PowerSync can start an upload 5 s
// late after a failed checkpoint request.
export default defineConfig({
  test: { testTimeout: 20_000, setupFiles: ['./tooling/hermes-intl.ts'] },
})
