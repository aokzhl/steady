import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { CircleAlert, Hash, Plus, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import {
  foundCount,
  hasQuickAdd,
  listLabel,
  listProject,
  listSections,
  quickAddContext,
  quickAddDay,
  quickAddLabels,
  quickAddProject,
} from '@steady/task-sync/task-list'
import { noFilter } from '@steady/task-sync/list-filter'
import { ArchiveBanner, ProjectDot } from '@/modules/projects'
import { useSpace } from '@/modules/space'
import { titleProblem } from '@steady/task-sync/task-title'
import type { ListedRecord, TaskList, TaskListItem, TaskProject } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Fold, Rows, Swap } from '@/shared/ui/motion'
import { NoticeStatus } from './app-notice'
import { EmptyList } from './empty-list'
import { ListFilters } from './list-filters'
import { ListHeading } from './list-heading'
import { ListRow } from './listed-task'
import { notRestored } from './task-details'
import { markNotSaved, skipNotSaved } from './subtasks'
import { DeskInspector, useTaskDesk } from './task-desk'
import { useRestoredTasks, useTasks } from './tasks-provider'

type Space = NonNullable<ReturnType<typeof useTasks>['space']>

/** The name of the list region for assistive technologies. */
const regionNames: Record<TaskList, string> = {
  all: 'Все задачи',
  today: 'Задачи на сегодня',
  tomorrow: 'Задачи на завтра',
  next7: 'Задачи на следующие 7 дней',
  inbox: 'Входящие задачи',
  completed: 'Выполненные задачи',
  deleted: 'Удалённые задачи',
}

/**
 * The quick add line: Enter adds the task with the day of the list and Escape clears the line. The
 * new task is selected, in «Входящие» if the list does not show it, and the line keeps the focus.
 */
const QuickAdd = ({ space }: { space: Space }) => {
  const { list, today, visit } = useTasks()
  const { create } = space
  const { register, handleSubmit, getValues, reset, formState } = space.quickAdd
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  // The label of the list goes to the new task until the user takes it away, which holds for this
  // visit of the list.
  const label = space.labels.find(quickAddLabels(list)[0] ?? null)
  const [unlabelled, setUnlabelled] = useState<number | null>(null)
  const given = unlabelled === visit ? null : label
  // The title being added, and whether Enter has come for the next one meanwhile.
  const adding = useRef<string | null>(null)
  const addNext = useRef(false)
  async function add(title: string) {
    adding.current = title
    addNext.current = false
    // The failure shows below the line and keeps the title for a repeat.
    const task = await create
      .mutateAsync({
        title,
        day: quickAddDay(list, today),
        project: quickAddProject(list),
        labels: given ? [given.id] : [],
      })
      .catch(() => null)
    adding.current = null
    if (!task) return
    // The next title may be typed already, or before the next render: it stays, and so does its
    // registered field.
    if (getValues('title') === title) reset(undefined, { keepFieldsRef: true })
    if (!form.current) return
    space.added(task)
    if (addNext.current) form.current.requestSubmit()
  }
  const submit = (event: FormEvent) =>
    handleSubmit(({ title }) => {
      // Enter again while the task is being added must not add it twice.
      if (adding.current === null) void add(title)
      else addNext.current = title !== adding.current
    })(event)
  // An empty line says nothing: there is nothing to add.
  const problem = formState.errors.title?.message
  return (
    <form ref={form} className="quick-add-form" onSubmit={(event) => void submit(event)}>
      <div className="quick-add">
        <Plus aria-hidden />
        <input
          aria-label="Новая задача"
          placeholder="Добавить задачу…"
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? id : undefined}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            reset()
            // Nothing is left to repeat.
            if (create.isError) create.reset()
          }}
          {...register('title', {
            validate: (value) => value.trim() !== '' && (titleProblem(value) ?? true),
          })}
        />
        {given && (
          <span className="label-chip">
            <Hash aria-hidden />
            <span title={given.name}>{given.name}</span>
            <button
              type="button"
              aria-label={`Не ставить метку ${given.name}`}
              onClick={() => {
                setUnlabelled(visit)
                form.current?.querySelector('input')?.focus()
              }}
            >
              <X aria-hidden />
            </button>
          </span>
        )}
        <span className="quick-context">{quickAddContext(list, today, space.project)}</span>
      </div>
      {problem && (
        <p id={id} role="alert" className="mt-2 text-sm text-destructive">
          {problem}
        </p>
      )}
      {!problem && create.isError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          Не удалось создать задачу. Повторите попытку.
        </p>
      )}
    </form>
  )
}

/** A titled group of the list: «Просроченные» or a project, with its open tasks counted. */
const TaskGroup = ({
  title,
  project,
  open,
  children,
  of,
}: {
  title: string
  /** The project of the group, null for «Входящие»; without it the group has no dot. */
  project: TaskProject | null | undefined
  open: number
  /** The list its rows are of. */
  of: string
  children: ReactNode
}) => {
  const id = useId()
  return (
    <section aria-labelledby={id} className="task-group">
      <div className="group-heading">
        {project !== undefined && <ProjectDot project={project} />}
        <h2 id={id}>{title}</h2>
        <small>
          <span className="sr-only">открытых: </span>
          {open}
        </small>
      </div>
      <Rows of={of}>{children}</Rows>
    </section>
  )
}

/** The space could not be opened or read; «Повторить» opens it anew. */
export const ReadError = ({ space }: { space: Space }) => {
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
          if (!space.reopen.isPending) space.retry(space.quickAdd.getValues('title').trim() !== '')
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
export const TaskWorkspace = () => {
  const tasks = useRestoredTasks()
  if (tasks?.space) return <OpenList space={tasks.space} />
  // Without a space, as while the account context is checked, there is nothing to list.
  return (
    <main data-task-list="" className="workspace">
      {tasks && <ListHeading />}
    </main>
  )
}

const OpenList = observer(function OpenList({ space }: { space: Space }) {
  const { tasks } = useSpace()
  const { list, filter } = useTasks()
  const { items, itemsOf, day, failed, empty, firstLoad, notSaved, focusList, listFocus } = space
  const noItems = items?.length === 0
  const addButton = useRef<HTMLButtonElement>(null)
  const desk = useTaskDesk(
    space,
    items,
    useCallback(() => addButton.current, []),
  )
  const { details, notice } = desk
  const region = useRef<HTMLElement>(null)
  // The list may be back only now, if the details took its place.
  const handledFocus = useRef(listFocus)
  useLayoutEffect(() => {
    if (handledFocus.current === listFocus) return
    handledFocus.current = listFocus
    ;(region.current ?? addButton.current)?.focus({ preventScroll: true })
  }, [listFocus])
  /**
   * Whether the focus is in the list. The last row that goes away with it gives it to the list; while
   * others remain, the browser goes on with Tab from the place of the row.
   */
  const focusInList = useRef(false)
  useLayoutEffect(() => {
    if (!noItems || !focusInList.current || document.activeElement !== document.body) return
    region.current?.focus({ preventScroll: true })
  }, [noItems])
  const { project, projects, labels } = space
  /** «Восстановить» of the project takes the focus once its menu has archived it. */
  const [archivedHere, setArchivedHere] = useState(false)
  const bannerFocused = useCallback(() => setArchivedHere(false), [])
  const near = space.notice.notice?.near
  const { selected, expanded, focusRow, trigger, work } = desk.rows
  const rowsById = new Map(tasks.rows?.map((row) => [row.id, row]))
  /** `id` if it is of the row or of a subtask under it: the other rows do not hear of it. */
  const within = ({ id: own, children }: ListedRecord, id: string | null) =>
    id !== null && (own === id || children.some((child) => child.id === id)) ? id : null
  const row = ({ id, taskId }: TaskListItem) => {
    const record = rowsById.get(id)
    return (
      record && (
        <ListRow
          key={id}
          row={record}
          list={list}
          filter={filter}
          today={day}
          isExpanded={expanded.includes(taskId)}
          selected={within(record, selected)}
          focused={within(record, focusRow)}
          trigger={trigger}
          work={work}
        />
      )
    )
  }
  return (
    <>
      <NoticeStatus notice={space.notice} />
      <main data-task-list="" className="workspace">
        <ListHeading
          addTask={{ ref: addButton, open: () => space.openForm() }}
          onArchived={() => setArchivedHere(true)}
        />
        <div className="desk-content">
          {project?.archived && (
            <ArchiveBanner
              project={project.id}
              takesFocus={archivedHere}
              onFocused={bannerFocused}
              onRestored={focusList}
            />
          )}
          {hasQuickAdd(list, project) && <QuickAdd space={space} />}
          {!details.inDetails && near === 'line' && notice}
          <ListFilters
            list={list}
            project={project}
            filter={filter}
            labels={labels.all ?? []}
            onChange={space.narrow}
            count={failed || !items ? null : foundCount(items)}
          />
          {!details.inDetails && near !== 'line' && notice}
          {failed && <ReadError space={space} />}
          {projects.failure !== null && (
            <p role="alert" className="mb-4 text-sm text-destructive">
              {projects.failure}
            </p>
          )}
          {labels.failure !== null && (
            <p role="alert" className="mb-4 text-sm text-destructive">
              {labels.failure}
            </p>
          )}
          {notSaved.completed !== undefined && (
            <p role="alert" className="mb-4 text-sm text-destructive">
              {markNotSaved}
            </p>
          )}
          {notSaved.skipped !== undefined && (
            <p role="alert" className="mb-4 text-sm text-destructive">
              {skipNotSaved(notSaved.skipped.refusal)}
            </p>
          )}
          {list === 'deleted' && space.restore.failed !== null && !details.inDetails && (
            <p role="alert" className="mb-4 text-sm text-destructive">
              {space.restore.failed.refusal ?? notRestored}
            </p>
          )}
          {items && (
            <section
              ref={region}
              tabIndex={-1}
              aria-label={
                typeof list === 'string'
                  ? regionNames[list]
                  : listProject(list) === null
                    ? `Задачи с меткой ${labels.find(listLabel(list))?.name ?? ''}`.trimEnd()
                    : `Задачи проекта ${project?.name ?? ''}`.trimEnd()
              }
              className="task-list"
              onFocus={() => (focusInList.current = true)}
              // A row that goes away takes the focus without leaving the list.
              onBlur={(event) => (focusInList.current = !event.target.isConnected)}
            >
              {!failed && noItems && !space.narrowing && empty !== null && firstLoad !== null && (
                <EmptyList
                  list={list}
                  project={project}
                  labels={labels.all ?? []}
                  storageEmpty={empty}
                  firstLoad={firstLoad}
                  filter={filter}
                  onReset={() => {
                    space.narrow(noFilter)
                    focusList()
                  }}
                />
              )}
              <Swap of={itemsOf}>
                <Rows of={itemsOf}>
                  {listSections(list, items).map((section) =>
                    section.title === null ? (
                      section.items.map(row)
                    ) : (
                      <Fold key={section.key} id={section.key}>
                        <TaskGroup
                          title={section.title}
                          project={section.key === 'overdue' ? undefined : section.project}
                          open={section.open}
                          of={itemsOf}
                        >
                          {section.items.map(row)}
                        </TaskGroup>
                      </Fold>
                    ),
                  )}
                </Rows>
              </Swap>
            </section>
          )}
        </div>
      </main>
      <DeskInspector desk={desk} today={day} docked={{ reading: items === null && !failed }} />
    </>
  )
})
