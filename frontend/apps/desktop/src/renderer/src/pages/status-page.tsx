import { Link } from '@tanstack/react-router'
import { ServiceHealth } from '@/modules/service-health'

export function StatusPage() {
  return (
    <main className="mx-auto max-w-lg px-5 py-[clamp(2rem,8vw,5rem)]">
      <h1 className="mb-8 text-3xl font-semibold tracking-tight">Steady</h1>
      <section aria-labelledby="services">
        <h2 id="services" className="mb-3 text-base font-medium text-muted-foreground">
          Состояние сервисов
        </h2>
        <ServiceHealth />
      </section>
      <Link to="/today" className="mt-6 inline-block text-primary underline">
        Сегодня
      </Link>
    </main>
  )
}
