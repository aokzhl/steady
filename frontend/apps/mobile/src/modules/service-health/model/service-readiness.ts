import { queryOptions } from '@tanstack/react-query'
import { readServiceReadiness, type Service } from '../api/service-readiness'

export function serviceReadinessOptions(service: Service) {
  return queryOptions({
    queryKey: ['service-readiness', service],
    queryFn: ({ signal }) => readServiceReadiness(service, signal),
    refetchInterval: 2_000,
    retry: false,
    networkMode: 'always',
  })
}
