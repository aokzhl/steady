import { useEffect, useState } from 'react'

import { readSsoStatus, type SsoStatus } from './sso-status'

const statusLabels = {
  checking: 'Проверяем…',
  ready: 'Доступен',
  unavailable: 'Недоступен',
} satisfies Record<SsoStatus | 'checking', string>

export function App() {
  const [status, setStatus] = useState<keyof typeof statusLabels>('checking')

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
    <main>
      <h1>Steady</h1>
      <section aria-labelledby="services">
        <h2 id="services">Состояние сервисов</h2>
        <dl>
          <div className="service">
            <dt>sso</dt>
            <dd role="status" aria-label="Состояние sso" data-state={status}>
              {statusLabels[status]}
            </dd>
          </div>
        </dl>
      </section>
    </main>
  )
}
