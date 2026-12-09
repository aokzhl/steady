import { queryOptions } from '@tanstack/react-query'
import { getAccount } from '@/shared/api'

export function accountOptions() {
  return queryOptions({
    queryKey: ['account'],
    queryFn: getAccount,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: 'always',
  })
}
