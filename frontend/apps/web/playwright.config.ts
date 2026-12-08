import { defineConfig } from '@playwright/test'

const port = Number(process.env.STEADY_WEB_SMOKE_PORT ?? '4173')
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error('STEADY_WEB_SMOKE_PORT must be an integer from 1 to 65535')
}
const url = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  use: {
    baseURL: url,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `pnpm preview --port ${port}`,
    url,
    timeout: 30_000,
  },
})
