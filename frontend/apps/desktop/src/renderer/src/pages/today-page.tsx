import { Link } from '@tanstack/react-router'
import { TodayTasks } from '@/modules/tasks'

export function TodayPage() {
  return (
    <div className="today-window flex min-h-screen">
      <nav
        aria-label="Разделы"
        className="flex w-14 shrink-0 justify-center border-r bg-[var(--rail)] py-5"
      >
        <Link
          to="/"
          title="К сервисам Steady"
          aria-label="К сервисам Steady"
          className="h-fit rounded-lg bg-primary px-2 py-1 font-semibold text-primary-foreground"
        >
          S
        </Link>
      </nav>
      <aside className="hidden w-44 shrink-0 border-r bg-[var(--side)] p-4 min-[1080px]:block">
        <h2 className="mb-5 text-heading font-semibold">Задачи</h2>
        <div aria-current="page" className="rounded-md bg-[var(--active)] px-3 py-2">
          Сегодня
        </div>
      </aside>
      <TodayTasks />
    </div>
  )
}
