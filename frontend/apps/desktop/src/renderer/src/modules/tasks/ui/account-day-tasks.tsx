import type { ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { useAccountDayTasks } from '../model/account-day-tasks'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Input } from '@/shared/ui/input'

type CreateTask = ReturnType<typeof useAccountDayTasks>['create']

function NewTaskForm({ create }: { create: CreateTask }) {
  const { register, handleSubmit, reset } = useForm({ defaultValues: { title: '' } })
  return (
    <form
      className="mb-4 flex flex-wrap items-center gap-2"
      onSubmit={handleSubmit(({ title }) => create.mutate(title, { onSuccess: () => reset() }))}
    >
      <label htmlFor="new-task" className="sr-only">
        Новая задача
      </label>
      <Input
        id="new-task"
        className="min-w-0 flex-1"
        placeholder="Новая задача на сегодня"
        maxLength={500}
        {...register('title', { required: true, validate: (value) => value.trim() !== '' })}
      />
      <Button type="submit" disabled={create.isPending}>
        Добавить
      </Button>
      {create.isError && (
        <p role="alert" className="w-full">
          Не удалось создать задачу. Повторите попытку.
        </p>
      )}
    </form>
  )
}

export function AccountDayTasks({ scope, accountMenu }: { scope: string; accountMenu: ReactNode }) {
  const { tasks, failed, create, complete } = useAccountDayTasks(scope)
  return (
    <main data-task-list="" className="min-w-0 flex-1 bg-workspace px-6 py-8">
      <header className="mb-7 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-screen font-semibold tracking-tight">Сегодня</h1>
        {accountMenu}
      </header>
      <NewTaskForm create={create} />
      {failed && <p role="alert">Не удалось открыть задачи аккаунта.</p>}
      {complete.isError && <p role="alert">Не удалось изменить отметку. Повторите попытку.</p>}
      {tasks && tasks.length > 0 && (
        <section aria-label="Задачи аккаунта на сегодня" className="rounded-xl border bg-card">
          {tasks.map((task) => {
            const note = deliveryNote(task.delivery)
            const unaccepted = awaitsChoice(task.delivery)
            return (
              <div
                key={task.id}
                data-task-id={task.id}
                className="flex min-h-[var(--row-compact)] flex-wrap items-center gap-3 px-4 py-2"
              >
                <Checkbox
                  aria-label={'Выполнено: ' + task.title}
                  checked={task.completed}
                  disabled={unaccepted}
                  aria-describedby={note ? 'delivery-' + task.id : undefined}
                  onChange={(event) =>
                    complete.mutate({ id: task.id, completed: event.target.checked })
                  }
                />
                <span
                  className={
                    'min-w-0 flex-1 wrap-anywhere ' +
                    (task.completed ? 'text-muted-foreground line-through' : '')
                  }
                >
                  {task.title}
                </span>
                {note && (
                  <span
                    id={'delivery-' + task.id}
                    data-delivery={task.delivery.state}
                    className={
                      'text-sm ' + (unaccepted ? 'text-destructive' : 'text-muted-foreground')
                    }
                  >
                    {note}
                  </span>
                )}
              </div>
            )
          })}
        </section>
      )}
    </main>
  )
}
