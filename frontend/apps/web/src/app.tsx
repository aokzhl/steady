import { useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'

import { readSsoStatus, type SsoStatus } from './sso-status'

const statusDetails = {
  checking: { label: 'Проверяем…', variant: 'secondary' },
  ready: { label: 'Доступен', variant: 'default' },
  unavailable: { label: 'Недоступен', variant: 'destructive' },
} as const

export function App() {
  const [status, setStatus] = useState<SsoStatus | 'checking'>('checking')

  useEffect(() => {
    const controller = new AbortController()
    let nextCheck: number | undefined

    async function check() {
      const currentStatus = await readSsoStatus(controller.signal)
      if (controller.signal.aborted) return

      setStatus(currentStatus)
      nextCheck = window.setTimeout(() => void check(), 2_000)
    }

    void check()
    return () => {
      controller.abort()
      window.clearTimeout(nextCheck)
    }
  }, [])

  return (
    <main className="mx-auto max-w-lg px-5 py-[clamp(2rem,8vw,5rem)]">
      <h1 className="mb-8 text-3xl font-semibold tracking-tight">Steady</h1>
      <section aria-labelledby="services">
        <h2 id="services" className="mb-3 text-base font-medium text-muted-foreground">
          Состояние сервисов
        </h2>
        <dl className="flex flex-wrap items-baseline justify-between gap-3 rounded-xl border bg-card p-4 text-card-foreground">
          <dt>sso</dt>
          <dd role="status" aria-label="Состояние sso">
            <Badge variant={statusDetails[status].variant}>{statusDetails[status].label}</Badge>
          </dd>
        </dl>
      </section>
    </main>
  )
}
