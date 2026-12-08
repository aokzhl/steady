import { afterEach, expect, test, vi } from 'vitest'

import { readServiceReadiness } from './service-readiness'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('uses the main-process origin for the selected service', async () => {
  vi.stubGlobal('fetch', async (url: URL) =>
    url.href === 'http://127.0.0.1:8002/health/ready'
      ? Response.json({ status: 'ready' })
      : Response.json({ status: 'unavailable' }, { status: 503 }),
  )
  const origins = { sso: 'http://127.0.0.1:8001', focus: 'http://127.0.0.1:8002' }

  await expect(readServiceReadiness('focus', origins)).resolves.toBe('ready')
  await expect(readServiceReadiness('sso', origins)).resolves.toBe('unavailable')
})
