import { afterEach, expect, test, vi } from 'vitest'

import { readServiceStatus } from './service-status'

afterEach(() => {
  vi.unstubAllGlobals()
})

test('reports readiness for a successful readiness response', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ status: 'ready' }))

  await expect(readServiceStatus('sso', new AbortController().signal)).resolves.toBe('ready')
})

test('reports unavailable for HTTP errors even when the response body says ready', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ status: 'ready' }, { status: 503 }))

  await expect(readServiceStatus('sso', new AbortController().signal)).resolves.toBe('unavailable')
})

test('reports unavailable if the server responds with a different document', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ healthy: true }))

  await expect(readServiceStatus('sso', new AbortController().signal)).resolves.toBe('unavailable')
})

test('reports unavailable when the request fails', async () => {
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Network error')
  })

  await expect(readServiceStatus('sso', new AbortController().signal)).resolves.toBe('unavailable')
})

test('reads readiness from the selected service', async () => {
  vi.stubGlobal('fetch', async (url: string) => {
    return url === '/api/focus/health/ready'
      ? Response.json({ status: 'ready' })
      : Response.json({ status: 'unavailable' }, { status: 503 })
  })

  await expect(readServiceStatus('focus', new AbortController().signal)).resolves.toBe('ready')
})
