import { useAccountDayTasks } from '../model/account-day-tasks'
import { Checkbox } from '@/shared/ui/checkbox'

export function AccountDayTasks({ scope }: { scope: string }) {
  const { tasks, failed } = useAccountDayTasks(scope)
  return (
    <>
      {failed && <p role="alert">Не удалось открыть задачи аккаунта.</p>}
      {tasks && tasks.length > 0 && (
        <section aria-label="Задачи аккаунта на сегодня" className="mt-3 rounded-xl border bg-card">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="flex min-h-[var(--row-compact)] flex-wrap items-center gap-3 px-4 py-2"
            >
              <Checkbox aria-label="Выполнено" checked={task.completed} disabled readOnly />
              <span
                className={
                  'min-w-0 flex-1 wrap-anywhere ' +
                  (task.completed ? 'text-muted-foreground line-through' : '')
                }
              >
                {task.title}
              </span>
            </div>
          ))}
        </section>
      )}
    </>
  )
}
