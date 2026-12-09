import { useQuery } from '@tanstack/react-query'

import type { ServiceId } from '@/shared/api'
import { Badge } from '@/shared/ui/badge'

import { serviceReadinessOptions } from '../model/service-readiness-options'

const statusDetails = {
  checking: { label: 'Проверяем…', variant: 'secondary' },
  ready: { label: 'Доступен', variant: 'default' },
  unavailable: { label: 'Недоступен', variant: 'destructive' },
} as const

const serviceNames = { sso: 'sso', focus: 'Focus' }

function ServiceStatusRow({ service }: { service: ServiceId }) {
  const name = serviceNames[service]
  const { data, isError } = useQuery(serviceReadinessOptions(service))
  const status = isError ? 'unavailable' : (data ?? 'checking')

  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3 rounded-xl border bg-card p-4 text-card-foreground">
      <dt>{name}</dt>
      <dd role="status" aria-label={`Состояние ${name}`}>
        <Badge variant={statusDetails[status].variant}>{statusDetails[status].label}</Badge>
      </dd>
    </div>
  )
}

export function ServiceHealth() {
  return (
    <dl className="grid gap-3">
      <ServiceStatusRow service="sso" />
      <ServiceStatusRow service="focus" />
    </dl>
  )
}
