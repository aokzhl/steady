import { useId, type ReactNode } from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { CircleAlert, Inbox, Plus } from 'lucide-react'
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
import { Button } from '@/shared/ui/button'
import { useDetailsFocus } from './details-focus'
import { ListHeading } from './list-heading'
import { NoDetails, TaskDetails } from './task-details'
import { TaskRow } from './task-row'
import { useRestoredTasks, useTasks } from './tasks-provider'

type Space = NonNullable<ReturnType<typeof useTasks>['space']>
type Draft = { title: string }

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
 * task the list does not show, as one without a day, opens «Входящие» with it selected. The
 * typed title in `draft` outlives the line, which «Выполненные» does not have.
 */
function QuickAdd({ space, draft }: { space: Space; draft: UseFormReturn<Draft> }) {
  const { list, today, showList } = useTasks()
  const { create } = space
  const { register, handleSubmit, reset } = draft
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
              if (next !== list) showList(next, task.id)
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
            if (event.key !== 'Escape') return
            reset()
            // Nothing is left to repeat.
            if (create.isError) create.reset()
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

/** Instead of a list with nothing in it: an empty storage reads differently from an empty list. */
function EmptyList({ list, storageEmpty }: { list: TaskList; storageEmpty: boolean }) {
  return (
    <div className="empty-state">
      <Inbox aria-hidden />
      <div>
        <h2>{emptyListTitle(list, storageEmpty)}</h2>
        {storageEmpty && hasQuickAdd(list) && <p>Добавьте первую задачу в строке выше</p>}
      </div>
    </div>
  )
}

/** The space could not be opened or read; «Повторить» opens it anew. */
function ReadError({ space, draft }: { space: Space; draft: UseFormReturn<Draft> }) {
  return (
    <div className="empty-state read-error">
      <CircleAlert aria-hidden />
      <h2 role="alert">Не удалось открыть задачи</h2>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        // The button keeps the focus while the space opens, for another try.
        aria-disabled={space.reopen.isPending}
        onClick={() => {
          if (!space.reopen.isPending) space.retry(draft.getValues('title').trim() !== '')
        }}
      >
        Повторить
      </Button>
    </div>
  )
}

/**
 * The current list of the guest or an account: the quick add line, the list in its groups and
 * the details of the selected task beside it. Guest tasks have no delivery note.
 */
export function TaskWorkspace() {
  const tasks = useRestoredTasks()
  if (tasks?.space) return <OpenList space={tasks.space} />
  // Without a space, as while the account context is checked, there is nothing to list.
  return (
    <>
      <main data-task-list="" className="workspace">
        {tasks && <ListHeading />}
      </main>
      <NoDetails />
    </>
  )
}

function OpenList({ space }: { space: Space }) {
  const { list, today, visit } = useTasks()
  const draft = useForm<Draft>({ defaultValues: { title: '' } })
  const { items, failed, empty, complete, saveTime, timeFailed, selectedId, select } = space
  const selected = items?.find((item) => item.id === selectedId) ?? null
  const details = useDetailsFocus(selected?.id ?? null, visit)
  const noItems = items?.length === 0
  const saveError = selected !== null && timeFailed === selected.id && (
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
          {hasQuickAdd(list) && <QuickAdd space={space} draft={draft} />}
          {failed && <ReadError space={space} draft={draft} />}
          {complete.isError && (
            <p role="alert" className="mb-4 text-sm text-destructive">
              Не удалось изменить отметку. Повторите попытку.
            </p>
          )}
          {!failed && noItems && empty !== null && <EmptyList list={list} storageEmpty={empty} />}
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
      {selected ? (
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
          onEnter={() => {
            details.enter()
            // The first task shown by default is the user's choice once they work in it: another
            // one that comes before it now does not take its place.
            select(selected.id)
          }}
          onExit={details.exit}
          onLeave={details.leave}
        />
      ) : (
        <NoDetails choose={!failed && noItems} />
      )}
    </>
  )
}
