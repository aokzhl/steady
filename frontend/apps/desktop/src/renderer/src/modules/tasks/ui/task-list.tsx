import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { CircleAlert, Hash, Plus, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useForm, useFormState } from 'react-hook-form'
import {
  foundCount,
  hasQuickAdd,
  listLabel,
  listProject,
  listSections,
  quickAddContext,
} from '@steady/task-sync/task-list'
import { noFilter } from '@steady/task-sync/list-filter'
import { ArchiveBanner, ProjectDot } from '@/modules/projects'
import { titleProblem } from '@steady/task-sync/task-title'
import type { TaskList, TaskListItem, TaskProject } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Fold, Rows, Swap } from '@/shared/ui/motion'
import type { OpenSpace } from '../model/open-space'
import { NoticeStatus } from './app-notice'
import { EmptyList } from './empty-list'
import { ListFilters } from './list-filters'
import { ListHeading } from './list-heading'
import { ListRow } from './listed-task'
import { notRestored } from './details-problems'
import { markNotSaved, skipNotSaved } from './subtasks'
import { DeskInspector, useTaskDesk } from './task-desk'
import { useRestoredTasks, useTasks } from './tasks-provider'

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
const QuickAdd = observer(function QuickAdd({ space }: { space: OpenSpace }) {
  const { list, today } = useTasks()
  const { quickAdd, quickLabel } = space
  const { register, control } = useForm({ formControl: quickAdd.form.formControl })
  // What was wrong with the title is told also after the line comes back.
  const { errors } = useFormState({ control })
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => quickAdd.show(), [quickAdd])
  // An empty line says nothing: there is nothing to add.
  const problem = errors.title?.message
  return (
    <form ref={form} className="quick-add-form" onSubmit={(event) => void quickAdd.submit(event)}>
      <div className="quick-add">
        <Plus aria-hidden />
        <input
          aria-label="Новая задача"
          placeholder="Добавить задачу…"
          autoComplete="off"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? id : undefined}
          onKeyDown={(event) => event.key === 'Escape' && quickAdd.clear()}
          {...register('title', {
            validate: (value) => value.trim() !== '' && (titleProblem(value) ?? true),
          })}
        />
        {quickLabel && (
          <span className="label-chip">
            <Hash aria-hidden />
            <span title={quickLabel.name}>{quickLabel.name}</span>
            <button
              type="button"
              aria-label={`Не ставить метку ${quickLabel.name}`}
              onClick={() => {
                space.withoutLabel()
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
      {!problem && quickAdd.isFailed && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          Не удалось создать задачу. Повторите попытку.
        </p>
      )}
    </form>
  )
})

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
export const ReadError = observer(function ReadError({ space }: { space: OpenSpace }) {
  return (
    <div className="empty-state read-error">
      <CircleAlert aria-hidden />
      <h2 role="alert">Не удалось открыть задачи</h2>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        // The button keeps the focus while the space opens, for another try.
        aria-disabled={space.isReopening}
        onClick={() => {
          if (!space.isReopening) void space.retry(space.quickAdd.title.trim() !== '')
        }}
      >
        Повторить
      </Button>
    </div>
  )
})

/**
 * The current list of the guest or an account: the quick add line, the list in its groups and
 * the details of the selected task beside it. Guest tasks have no delivery note.
 */
export const TaskWorkspace = observer(function TaskWorkspace() {
  const tasks = useRestoredTasks()
  if (tasks?.space) return <OpenList space={tasks.space} />
  // Without a space, as while the account context is checked, there is nothing to list.
  return (
    <main data-task-list="" className="workspace">
      {tasks && <ListHeading />}
    </main>
  )
})

const OpenList = observer(function OpenList({ space }: { space: OpenSpace }) {
  const { list, filter } = useTasks()
  const { plain, firstLoad, focusList, listFocus, project } = space
  const { items, day, isFailed } = plain
  const { labels } = space.lists
  const { empty, hasMore } = space.stores.tasks
  const noItems = items?.length === 0
  const addButton = useRef<HTMLButtonElement>(null)
  const desk = useTaskDesk(
    space,
    space.listed,
    useCallback(() => addButton.current, []),
  )
  const { details, notice, latest } = desk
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
  /** «Восстановить» of the project takes the focus once its menu has archived it. */
  const [archivedHere, setArchivedHere] = useState(false)
  const archived = useCallback(() => setArchivedHere(true), [])
  const addTask = useMemo(() => ({ ref: addButton, open: () => space.openForm() }), [space])
  const bannerFocused = useCallback(() => setArchivedHere(false), [])
  const near = space.notice.notice?.near
  return (
    <>
      <NoticeStatus notice={space.notice} />
      <main data-task-list="" className="workspace">
        <ListHeading addTask={addTask} onArchived={archived} />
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
            count={isFailed || !items ? null : foundCount(items)}
            hasMore={hasMore}
          />
          {!details.inDetails && near !== 'line' && notice}
          {isFailed && <ReadError space={space} />}
          <ListProblems space={space} inDetails={details.inDetails} />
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
              {!isFailed &&
                noItems &&
                !plain.isNarrowing &&
                empty !== null &&
                firstLoad !== null && (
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
              <ListRows space={space} trigger={details.trigger} openTask={latest} />
              {hasMore && <ListEnd space={space} count={items.length} />}
            </section>
          )}
        </div>
      </main>
      <DeskInspector desk={desk} today={day} docked={{ reading: items === null && !isFailed }} />
    </>
  )
})

/** The rows in their groups. A choice of another task draws only the two rows it is about. */
const ListRows = observer(function ListRows({
  space,
  trigger,
  openTask,
}: Pick<ComponentProps<typeof ListRow>, 'space' | 'trigger' | 'openTask'>) {
  const { list, filter } = useTasks()
  const { items, itemsOf, day } = space.plain
  const { rows } = space.stores.tasks
  const rowsById = useMemo(() => new Map(rows?.map((row) => [row.id, row])), [rows])
  const row = ({ id }: TaskListItem) => (
    <ListRow
      key={id}
      space={space}
      shown={space.listed}
      row={rowsById.get(id)!}
      list={list}
      filter={filter}
      today={day}
      trigger={trigger}
      openTask={openTask}
    />
  )
  return (
    <Swap of={itemsOf}>
      <Rows of={itemsOf}>
        {listSections(list, items ?? []).map((section) =>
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
  )
})

/** How long before its end a list reads on, so that the user does not wait for the older tasks. */
const readsAhead = '800px'

/** The end of a list of the done tasks that has older ones: they are read as the user comes near it. */
const ListEnd = ({ space, count }: { space: OpenSpace; count: number }) => {
  const end = useRef<HTMLDivElement>(null)
  // Also with each new part: it may be shorter than the window.
  useEffect(() => {
    const element = end.current
    if (!element) return
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && space.stores.showMore(),
      { root: element.closest('.workspace'), rootMargin: readsAhead },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [space, count])
  return <div ref={end} aria-hidden />
}

/** Why the last commands of the list were not carried out. */
const ListProblems = observer(function ListProblems({
  space,
  inDetails,
}: {
  space: OpenSpace
  /** Whether the user works in the details, which tell the problem of their task. */
  inDetails: boolean
}) {
  const { list } = useTasks()
  const { projects, labels } = space.lists
  const { completed, skipped } = space.plain.notSaved
  const { failed } = space.commands.restore
  const problems = [
    ['project', projects.failure],
    ['label', labels.failure],
    ['mark', completed && markNotSaved],
    ['skip', skipped && skipNotSaved(skipped.refusal)],
    ['restore', list === 'deleted' && !inDetails && failed && (failed.refusal ?? notRestored)],
  ] as const
  return problems.map(
    ([kind, problem]) =>
      problem && (
        <p key={kind} role="alert" className="mb-4 text-sm text-destructive">
          {problem}
        </p>
      ),
  )
})
