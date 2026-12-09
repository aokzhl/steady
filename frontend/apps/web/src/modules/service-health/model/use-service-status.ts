import { useEffect, useState } from 'react'
import { readServiceStatus, type ServiceId, type ServiceStatus } from '../api/service-status'

export function useServiceStatus(service: ServiceId) {
  const [status, setStatus] = useState<ServiceStatus | 'checking'>('checking')

  useEffect(() => {
    const controller = new AbortController()
    let nextCheck: number | undefined

    async function check() {
      const currentStatus = await readServiceStatus(service, controller.signal)
      if (controller.signal.aborted) return

      setStatus(currentStatus)
      nextCheck = window.setTimeout(() => void check(), 2_000)
    }

    void check()
    return () => {
      controller.abort()
      window.clearTimeout(nextCheck)
    }
  }, [service])

  return status
}
