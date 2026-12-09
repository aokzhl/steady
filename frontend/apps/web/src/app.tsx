import { useEffect, useState } from 'react'

import { Catalog } from './catalog'
import { Badge } from '@/components/ui/badge'

import { readServiceStatus, type ServiceId, type ServiceStatus } from './service-status'

const statusDetails = {
  checking: { label: 'Проверяем…', variant: 'secondary' },
  ready: { label: 'Доступен', variant: 'default' },
  unavailable: { label: 'Недоступен', variant: 'destructive' },
} as const

const serviceNames = {
  sso: 'sso',
  focus: 'Focus',
} satisfies Record<ServiceId, string>

function ServiceStatusRow({ service }: { service: ServiceId }) {
  const name = serviceNames[service]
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

  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3 rounded-xl border bg-card p-4 text-card-foreground">
      <dt>{name}</dt>
      <dd role="status" aria-label={`Состояние ${name}`}>
        <Badge variant={statusDetails[status].variant}>{statusDetails[status].label}</Badge>
      </dd>
    </div>
  )
}

export function App() {
  if (window.location.pathname === '/ui') return <Catalog />
  return (
    <main className="mx-auto max-w-lg px-5 py-[clamp(2rem,8vw,5rem)]">
      <h1 className="mb-8 text-3xl font-semibold tracking-tight">Steady</h1>
      <section aria-labelledby="services">
        <h2 id="services" className="mb-3 text-base font-medium text-muted-foreground">
          Состояние сервисов
        </h2>
        <dl className="grid gap-3">
          <ServiceStatusRow service="sso" />
          <ServiceStatusRow service="focus" />
        </dl>
      </section>
      <a className="mt-6 inline-block text-primary underline" href="/ui">
        Каталог компонентов
      </a>
    </main>
  )
}
