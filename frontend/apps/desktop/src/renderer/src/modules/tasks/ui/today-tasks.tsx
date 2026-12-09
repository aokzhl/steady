import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Badge } from '@/shared/ui/badge'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { Input } from '@/shared/ui/input'

const title = 'Подготовить план на день'

function TimeInspector({
  time,
  onSave,
  onClose,
}: {
  time: string
  onSave: (value: string) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(time)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    field.current?.focus()
  }, [])
  return (
    <aside
      data-inspector=""
      aria-label="Детали задачи"
      className="fixed inset-0 z-10 overflow-y-auto bg-inspector p-6 min-[1080px]:static min-[1080px]:w-80 min-[1080px]:border-l"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
    >
      <h2 className="mb-6 text-heading font-semibold">{title}</h2>
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          onSave(draft)
        }}
      >
        <label htmlFor="planned-time" className="text-sm text-muted-foreground">
          Плановое время
        </label>
        <Input
          id="planned-time"
          ref={field}
          type="time"
          required
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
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

export function TodayTasks() {
  const [time, setTime] = useState('09:00')
  const [completed, setCompleted] = useState(false)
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
        <h1 className="mb-7 text-screen font-semibold tracking-tight">Сегодня</h1>
        <section aria-label="Задачи на сегодня" className="rounded-xl border bg-card">
          <div className="flex min-h-[var(--row-compact)] flex-wrap items-center gap-3 px-4 py-2">
            <Checkbox
              aria-label="Отметить выполнение"
              checked={completed}
              onChange={(e) => setCompleted(e.target.checked)}
            />
            <button
              ref={trigger}
              aria-expanded={inspecting}
              className={
                'min-w-0 flex-1 rounded text-left wrap-anywhere focus-visible:outline-2 focus-visible:outline-ring ' +
                (completed ? 'text-muted-foreground line-through' : '')
              }
              onClick={() => setInspecting(true)}
            >
              {title}
            </button>
            <Badge variant="secondary">{time}</Badge>
            <Dialog>
              <DialogTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Инструменты времени"
                  title="Инструменты времени"
                >
                  ▷
                </Button>
              </DialogTrigger>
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
      </main>
      {inspecting && (
        <TimeInspector
          time={time}
          onSave={(value) => {
            setTime(value)
            closeInspector()
          }}
          onClose={closeInspector}
        />
      )}
    </div>
  )
}
