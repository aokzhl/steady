import { useId, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { ListChecks, Plus } from 'lucide-react'
import { awaitsChoice } from '@steady/task-sync/delivery-note'
import {
  emptyListTitle,
  hasQuickAdd,
  listAfterAdding,
  listSections,
  quickAddContext,
  quickAddDay,
} from '@steady/task-sync/task-list'
import type { TaskList, TaskListItem } from '@/shared/api'
import { useDetailsFocus } from './details-focus'
import { ListHeading } from './list-heading'
import { TaskDetails } from './task-details'
import { TaskRow } from './task-row'
import { useTasks } from './tasks-provider'

type Space = NonNullable<ReturnType<typeof useTasks>['space']>

/** The name of the list region for assistive technologies. */
const regionNames: Record<TaskList, string> = {
  all: 'Все задачи',
  today: 'Задачи на сегодня',
  tomorrow: 'Задачи на завтра',
  next7: 'Задачи на следующие 7 дней',
  inbox: 'Входящие задачи',
  completed: 'Выполненные задачи',
}

/**
 * The quick add line: Enter adds the task with the day of the list and Escape clears the line. A
 * task the list does not show, as one without a day, opens «Входящие» with it selected.
 */
function QuickAdd({ space }: { space: Space }) {
  const { list, today, showList } = useTasks()
  const { create, select } = space
  const { register, handleSubmit, reset } = useForm({ defaultValues: { title: '' } })
  return (
    <form
      className="quick-add-form"
      onSubmit={handleSubmit(({ title }) => {
        // Enter again while the task is being added must not add it twice.
        if (create.isPending) return
        create.mutate(
          { title, day: quickAddDay(list, today) },
          {
            onSuccess: (task) => {
              reset()
              const next = listAfterAdding(list, today, task)
              if (next === list) return
              showList(next)
              select(task.id)
            },
          },
        )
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
        <span className="quick-context">{quickAddContext(list, today)}</span>
      </div>
      {create.isError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          Не удалось создать задачу. Повторите попытку.
        </p>
      )}
    </form>
  )
}

/** A titled group of the list: «Просроченные» or a project, with its open tasks counted. */
function TaskGroup({
  title,
  open,
  children,
}: {
  title: string
  open: number
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="task-group">
      <div className="group-heading">
        <h2 id={id}>{title}</h2>
        <small>
          <span className="sr-only">открытых: </span>
          {open}
        </small>
      </div>
      {children}
    </section>
  )
}

/** The list of the window without a space to read, as while the account context is checked. */
function NoSpace() {
  return (
    <main data-task-list="" className="workspace">
      <ListHeading />
    </main>
  )
}

/**
 * The current list of the guest or an account: the quick add line, the list in its groups and
 * the details of the selected task beside it. Guest tasks have no delivery note.
 */
export function TaskWorkspace() {
  const { space } = useTasks()
  if (!space) return <NoSpace />
  return <OpenList space={space} />
}

function OpenList({ space }: { space: Space }) {
  const { list, today } = useTasks()
  const { items, failed, complete, saveTime, timeFailed, selectedId, select } = space
  const selected = items?.find((item) => item.id === selectedId) ?? null
  const details = useDetailsFocus(selected?.id ?? null)
  const saveError = timeFailed && (
    <p role="alert" className="text-sm text-destructive">
      Не удалось сохранить задачу. Повторите попытку.
    </p>
  )
  const row = (item: TaskListItem) => (
    <TaskRow
      key={item.id}
      data-task-id={item.id}
      title={item.title}
      completed={item.completed}
      onCompletedChange={(completed) => complete.mutate({ id: item.id, completed })}
      day={item.scheduledOn}
      today={today}
      minutes={item.plannedTime}
      delivery={item.delivery}
      details={{
        ref: item.id === selected?.id ? details.trigger : null,
        selected: item.id === selected?.id,
        open: () => {
          select(item.id)
          details.open(item.id)
        },
      }}
    />
  )
  return (
    <>
      <main data-task-list="" className="workspace">
        <ListHeading />
        <div className="desk-content">
          {hasQuickAdd(list) && <QuickAdd space={space} />}
          {failed && <p role="alert">Не удалось открыть задачи.</p>}
          {complete.isError && <p role="alert">Не удалось изменить отметку. Повторите попытку.</p>}
          {items && items.length === 0 && (
            <div className="empty-state">
              <ListChecks aria-hidden />
              <h2>{emptyListTitle(list)}</h2>
              {/* The lists of a day hint at the line above, as in the design. */}
              {quickAddDay(list, today) !== null && <p>Добавьте задачу в строке выше</p>}
            </div>
          )}
          {items && items.length > 0 && (
            <section aria-label={regionNames[list]}>
              {listSections(list, items).map((section) =>
                section.title === null ? (
                  section.items.map(row)
                ) : (
                  <TaskGroup key={section.key} title={section.title} open={section.open}>
                    {section.items.map(row)}
                  </TaskGroup>
                ),
              )}
            </section>
          )}
        </div>
      </main>
      {selected && (
        <TaskDetails
          key={selected.id}
          title={selected.title}
          day={selected.scheduledOn}
          today={today}
          minutes={selected.plannedTime}
          completed={selected.completed}
          completionLocked={awaitsChoice(selected.delivery)}
          open={details.inDetails}
          focusRequest={details.focusRequest}
          takeFocus={details.takeFocus}
          saveError={saveError}
          saveTime={(minutes) => saveTime(selected.id, minutes)}
          setCompleted={(completed) => complete.mutate({ id: selected.id, completed })}
          onEnter={details.enter}
          onExit={details.exit}
          onLeave={details.leave}
        />
      )}
    </>
  )
}
