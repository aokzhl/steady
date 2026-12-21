import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { ListChecks, Plus } from 'lucide-react'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import type { useDayTasks } from '../model/day-tasks'
import { useDetailsFocus } from './details-focus'
import { TaskDetails } from './task-details'
import { TaskRow } from './task-row'
import { TodayHeading } from './today-heading'

type DayTasksState = ReturnType<typeof useDayTasks>

/** The quick add line: Enter adds the task for today, Escape clears the line. */
function QuickAdd({ create }: { create: DayTasksState['create'] }) {
  const { register, handleSubmit, reset } = useForm({ defaultValues: { title: '' } })
  return (
    <form
      className="quick-add-form"
      onSubmit={handleSubmit(({ title }) => {
        // Enter again while the task is being added must not add it twice.
        if (!create.isPending) create.mutate(title, { onSuccess: () => reset() })
      })}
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

/**
 * Today of the guest or an account: the quick add line, the list and the details of the selected
 * task beside it. Guest tasks have no delivery note.
 */
export function DayTasks({ tasks, failed, create, complete, saveTime, timeFailed }: DayTasksState) {
  // The first task is selected until the user opens another one.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const selected = tasks?.find((task) => task.id === selectedId) ?? tasks?.[0] ?? null
  const details = useDetailsFocus()
  const saveError = timeFailed && (
    <p role="alert" className="text-sm text-destructive">
      Не удалось сохранить задачу. Повторите попытку.
    </p>
  )
  return (
    <>
      <main data-task-list="" className="workspace">
        <TodayHeading />
        <div className="desk-content">
          <QuickAdd create={create} />
          {failed && <p role="alert">Не удалось открыть задачи.</p>}
          {complete.isError && <p role="alert">Не удалось изменить отметку. Повторите попытку.</p>}
          {tasks && tasks.length === 0 && (
            <div className="empty-state">
              <ListChecks aria-hidden />
              <h2>На сегодня задач нет</h2>
              <p>Добавьте задачу в строке выше</p>
            </div>
          )}
          {tasks && tasks.length > 0 && (
            <section aria-label="Задачи на сегодня">
              {tasks.map((task) => (
                <TaskRow
                  key={task.id}
                  data-task-id={task.id}
                  title={task.title}
                  completed={task.completed}
                  onCompletedChange={(completed) => complete.mutate({ id: task.id, completed })}
                  minutes={task.plannedTime ?? null}
                  delivery={task.delivery}
                  details={{
                    ref: task.id === selected?.id ? details.trigger : null,
                    selected: task.id === selected?.id,
                    open: () => {
                      setSelectedId(task.id)
                      details.open()
                    },
                  }}
                />
              ))}
            </section>
          )}
        </div>
      </main>
      {selected && (
        <TaskDetails
          key={selected.id}
          title={selected.title}
          minutes={selected.plannedTime ?? null}
          completed={selected.completed}
          completionLocked={awaitsChoice(selected.delivery)}
          open={details.inDetails}
          focusRequest={details.focusRequest}
          saveError={saveError}
          saveTime={(minutes) => saveTime(selected.id, minutes)}
          setCompleted={(completed) => complete.mutate({ id: selected.id, completed })}
          onEnter={details.enter}
          onLeave={details.leave}
        />
      )}
    </>
  )
}
