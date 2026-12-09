import { z } from 'zod'

import type { ServiceId, ServiceStatus } from '../../../../ipc'

const readyResponse = z.object({ status: z.literal('ready') })

export async function readServiceReadiness(
  service: ServiceId,
  origins: Readonly<Record<ServiceId, string>>,
): Promise<ServiceStatus> {
  try {
    const url = new URL('health/ready', origins[service].replace(/\/?$/, '/'))
    const response = await fetch(url, {
      signal: AbortSignal.timeout(4_000),
      redirect: 'error',
    })

    if (response.ok && readyResponse.safeParse(await response.json()).success) {
      return 'ready'
    }
  } catch {
    return 'unavailable'
  }
  return 'unavailable'
}
