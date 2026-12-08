import { afterEach, expect, test, vi } from 'vitest'

import { readSsoStatus } from './sso-status'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('reports readiness for a successful readiness response', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ status: 'ready' }))

  await expect(readSsoStatus(new AbortController().signal)).resolves.toBe('ready')
})

test('reports unavailable for HTTP errors even when the response body says ready', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ status: 'ready' }, { status: 503 }))

  await expect(readSsoStatus(new AbortController().signal)).resolves.toBe('unavailable')
})

test('reports unavailable if the server responds with a different document', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ healthy: true }))

  await expect(readSsoStatus(new AbortController().signal)).resolves.toBe('unavailable')
})

test('reports unavailable when the request fails', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Network error')
  })

  await expect(readSsoStatus(new AbortController().signal)).resolves.toBe('unavailable')
})
