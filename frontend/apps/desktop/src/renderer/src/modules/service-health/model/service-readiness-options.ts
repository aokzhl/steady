import { queryOptions } from '@tanstack/react-query'

import { readServiceReadiness, type ServiceId } from '@/shared/api'

export function serviceReadinessOptions(service: ServiceId) {
  return queryOptions({
    queryKey: ['service-readiness', service],
    queryFn: () => readServiceReadiness(service),
    refetchInterval: 2_000,
    retry: false,
    networkMode: 'always',
  })
}
