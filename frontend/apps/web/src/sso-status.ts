export type SsoStatus = 'ready' | 'unavailable'

export async function readSsoStatus(signal: AbortSignal): Promise<SsoStatus> {
  try {
    const response = await fetch('/api/sso/health/ready', {
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(4_000)]),
    })
    if (!response.ok) return 'unavailable'

    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && 'status' in body && body.status === 'ready') {
      return 'ready'
    }
  } catch {
    return 'unavailable'
  }
  return 'unavailable'
}
