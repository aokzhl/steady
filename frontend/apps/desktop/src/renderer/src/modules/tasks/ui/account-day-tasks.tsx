import { useForm } from 'react-hook-form'
import { ListChecks, Plus } from 'lucide-react'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import { taskRowMeta } from '@steady/task-sync/task-row'
import type { useAccountDayTasks } from '../model/account-day-tasks'
import { TaskRow } from './task-row'
import { TodayHeading } from './today-heading'

type AccountTasks = ReturnType<typeof useAccountDayTasks>

/** The quick add line: Enter adds the task for today, Escape clears the line. */
function QuickAdd({ create }: { create: AccountTasks['create'] }) {
  const { register, handleSubmit, reset } = useForm({ defaultValues: { title: '' } })
  return (
    <form
      className="quick-add-form"
      onSubmit={handleSubmit(({ title }) => create.mutate(title, { onSuccess: () => reset() }))}
    >
      <div className="quick-add">
        <Plus aria-hidden />
        <input
          aria-label="Новая задача"
          placeholder="Добавить задачу…"
          maxLength={500}
          autoComplete="off"
          onKeyDown={(event) => {
            if (event.key === 'Escape') reset()
          }}
          {...register('title', { required: true, validate: (value) => value.trim() !== '' })}
        />
        <span className="quick-context">Сегодня</span>
      </div>
      {create.isError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          Не удалось создать задачу. Повторите попытку.
        </p>
      )}
    </form>
  )
}

export function AccountDayTasks({ tasks, failed, create, complete }: AccountTasks) {
  return (
    <main data-task-list="" className="workspace">
      <TodayHeading />
      <div className="desk-content">
        <QuickAdd create={create} />
        {failed && <p role="alert">Не удалось открыть задачи аккаунта.</p>}
        {complete.isError && <p role="alert">Не удалось изменить отметку. Повторите попытку.</p>}
        {tasks && tasks.length === 0 && (
          <div className="empty-state">
            <ListChecks aria-hidden />
            <h2>На сегодня задач нет</h2>
            <p>Добавьте задачу в строке выше</p>
          </div>
        )}
        {tasks && tasks.length > 0 && (
          <section aria-label="Задачи аккаунта на сегодня">
            {tasks.map((task) => (
              <TaskRow
                key={task.id}
                data-task-id={task.id}
                title={task.title}
                completed={task.completed}
                locked={awaitsChoice(task.delivery)}
                onCompletedChange={(completed) => complete.mutate({ id: task.id, completed })}
                meta={taskRowMeta({ delivery: task.delivery })}
                delivery={{
                  id: 'delivery-' + task.id,
                  state: task.delivery.state,
                  alarming: awaitsChoice(task.delivery),
                }}
              />
            ))}
          </section>
        )}
      </div>
    </main>
  )
}
