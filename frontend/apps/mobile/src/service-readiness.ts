import { queryOptions } from '@tanstack/react-query'
import { Platform } from 'react-native'
import { z } from 'zod'

const host = Platform.OS === 'android' ? '10.0.2.2' : 'localhost'
const origins = {
  sso: process.env.EXPO_PUBLIC_STEADY_SSO_ORIGIN ?? `http://${host}:8001`,
  focus: process.env.EXPO_PUBLIC_STEADY_FOCUS_ORIGIN ?? `http://${host}:8002`,
}
const readiness = z.object({ status: z.literal('ready') })

export type Service = keyof typeof origins

export function serviceReadinessOptions(service: Service) {
  return queryOptions({
    queryKey: ['service-readiness', service],
    queryFn: ({ signal }) => readServiceReadiness(service, signal),
    refetchInterval: 2_000,
    retry: false,
    networkMode: 'always',
  })
}

async function readServiceReadiness(service: Service, signal: AbortSignal) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal.aborted) abort()
  signal.addEventListener('abort', abort)
  const timeout = setTimeout(abort, 3_000)
  try {
    const url = new URL('/health/ready', origins[service]).href
    const response = await fetch(url, { signal: controller.signal })
    if (!response.ok) return 'unavailable'
    return readiness.safeParse(await response.json()).success ? 'ready' : 'unavailable'
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}
