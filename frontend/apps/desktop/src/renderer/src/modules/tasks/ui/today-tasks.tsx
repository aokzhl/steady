import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { formatPlannedTime, parsePlannedTime } from '@steady/task-sync/task-row'
import { useDemoTask } from '../model/demo-task'
import { AccountDayTasks } from './account-day-tasks'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'

const title = 'Подготовить план на день'

/** The planned time as the interface shows it: 24-hour, or the stored value if malformed. */
function plannedTime(value: string) {
  const minutes = parsePlannedTime(value)
  return minutes === null ? value : formatPlannedTime(minutes)
}

function TimeInspector({
  time,
  completed,
  saveError,
  onSave,
  onClose,
}: {
  time: string
  completed: boolean
  saveError: ReactNode
  onSave: (value: string) => void
  onClose: () => void
}) {
  const { register, handleSubmit, setFocus } = useForm({ defaultValues: { time } })
  useEffect(() => {
    setFocus('time')
  }, [setFocus])
  return (
    <aside
      data-inspector=""
      aria-label="Детали задачи"
      className="today-inspector overflow-y-auto bg-inspector p-6"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
    >
      <Button className="inspector-back mb-4" variant="ghost" type="button" onClick={onClose}>
        ← Назад
      </Button>
      <h2 className="text-heading font-semibold">{title}</h2>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">
        {completed ? 'Выполнено' : 'Запланировано'}
      </p>
      <form className="grid gap-3" onSubmit={handleSubmit(({ time }) => onSave(time))}>
        <label htmlFor="planned-time" className="text-sm text-muted-foreground">
          Плановое время
        </label>
        <Input id="planned-time" {...register('time', { required: true })} type="time" required />
        {saveError}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="submit">Готово</Button>
          <Button variant="outline" type="button" onClick={onClose}>
            Отмена
          </Button>
        </div>
      </form>
    </aside>
  )
}

type TodayTasksProps = { scope: string | null; accountTasks: boolean; accountMenu: ReactNode }

export function TodayTasks({ scope, accountTasks, accountMenu }: TodayTasksProps) {
  // An account works with its synced tasks; the demo task belongs to the guest only.
  if (accountTasks && scope)
    return <AccountDayTasks key={scope} scope={scope} accountMenu={accountMenu} />
  return <ScopedTaskList key={scope} scope={scope} accountMenu={accountMenu} />
}

function ScopedTaskList({ scope, accountMenu }: { scope: string | null; accountMenu: ReactNode }) {
  const { task, error, update } = useDemoTask(scope)
  const saveError = error === 'write' && (
    <p role="alert">Не удалось сохранить задачу. Повторите попытку.</p>
  )
  const [inspecting, setInspecting] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (!inspecting && restoreFocus.current) {
      trigger.current?.focus()
      restoreFocus.current = false
    }
  }, [inspecting])
  function closeInspector() {
    restoreFocus.current = true
    setInspecting(false)
  }

  return (
    <div className="flex min-w-0 flex-1">
      <main data-task-list="" className="min-w-0 flex-1 bg-workspace px-6 py-8">
        <header className="mb-7 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-screen font-semibold tracking-tight">Сегодня</h1>
          {accountMenu}
        </header>
        {error === 'read' && <p role="alert">Не удалось открыть задачу.</p>}
        {!inspecting && saveError}
        {task && (
          <section aria-label="Задачи на сегодня" className="rounded-xl border bg-card">
            <div className="flex min-h-[var(--row-compact)] flex-wrap items-center gap-3 px-4 py-2">
              <Checkbox
                aria-label="Отметить выполнение"
                checked={task.completed}
                onChange={(e) => update({ completed: e.target.checked })}
              />
              <button
                ref={trigger}
                aria-expanded={inspecting}
                className={
                  'min-w-0 flex-1 rounded text-left wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring ' +
                  (task.completed ? 'text-muted-foreground line-through' : '')
                }
                onClick={() => setInspecting(true)}
              >
                {title}
              </button>
              <Badge variant="secondary">{plannedTime(task.time)}</Badge>
              <Dialog>
                <span className="group relative inline-flex">
                  <DialogTrigger asChild>
                    <Button size="icon-sm" variant="ghost" aria-label="Инструменты времени">
                      ▷
                    </Button>
                  </DialogTrigger>
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute right-0 bottom-full hidden whitespace-nowrap rounded border bg-popover px-2 py-1 text-sm group-hover:block group-focus-within:block"
                  >
                    Инструменты времени
                  </span>
                </span>
                <DialogContent aria-describedby={undefined}>
                  <DialogTitle className="text-heading font-semibold">
                    Инструменты времени
                  </DialogTitle>
                  <ul className="grid gap-2">
                    <li>Помодоро</li>
                    <li>Секундомер</li>
                  </ul>
                  <DialogClose asChild>
                    <Button variant="outline">Закрыть</Button>
                  </DialogClose>
                </DialogContent>
              </Dialog>
            </div>
          </section>
        )}
      </main>
      {inspecting && task && (
        <TimeInspector
          time={task.time}
          completed={task.completed}
          saveError={saveError}
          onSave={async (value) => {
            if (await update({ time: value })) closeInspector()
          }}
          onClose={closeInspector}
        />
      )}
    </div>
  )
}
