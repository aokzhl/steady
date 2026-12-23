import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import { CircleAlert, Hash, Plus, X } from 'lucide-react'
import {
  foundCount,
  hasQuickAdd,
  isArchived,
  listLabel,
  listProject,
  listSections,
  quickAddContext,
  quickAddDay,
  quickAddLabels,
  quickAddProject,
  rowCompletedAt,
  rowProject,
} from '@steady/task-sync/task-list'
import { noFilter } from '@steady/task-sync/list-filter'
import { isOfWeek } from '@steady/task-sync/series'
import { childrenShown, pathLabel, restoreProblem } from '@steady/task-sync/subtask'
import { ArchiveBanner, ProjectDot } from '@/modules/projects'
import { titleProblem } from '@steady/task-sync/task-title'
import type { TaskList, TaskListItem, TaskProject } from '@/shared/api'
import { useCommandKey } from '@/shared/lib/shortcut'
import { Button } from '@/shared/ui/button'
import { AppNotice, NoticeStatus } from './app-notice'
import { parentOf } from '../model/selection'
import { useDetailsFocus } from './details-focus'
import { EmptyList } from './empty-list'
import { ListFilters } from './list-filters'
import { ListHeading } from './list-heading'
import { NewTaskForm } from './new-task-form'
import { NoDetails, notRestored, TaskDetails } from './task-details'
import { SubtaskRow } from './subtask-row'
import { markNotSaved, skipNotSaved } from './subtasks'
import { TaskRow } from './task-row'
import { useRestoredTasks, useTasks } from './tasks-provider'

type Space = NonNullable<ReturnType<typeof useTasks>['space']>
type Draft = { title: string }

/** How long after a deletion another press of its button counts as the same one, in ms. */
const repeatedPress = 500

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
 * The typed title in `draft` outlives the line, which «Выполненные» and «Удалённые» do not have.
 */
function QuickAdd({ space, draft }: { space: Space; draft: UseFormReturn<Draft> }) {
  const { list, today, visit } = useTasks()
  const { create } = space
  const { register, handleSubmit, getValues, reset, formState } = draft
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
function TaskGroup({
  title,
  project,
  open,
  children,
}: {
  title: string
  /** The project of the group, null for «Входящие»; without it the group has no dot. */
  project: TaskProject | null | undefined
  open: number
  children: ReactNode
}) {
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
      {children}
    </section>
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
  const { list, filter, sidebarHidden, visit, expanded, expand } = useTasks()
  const draft = useForm<Draft>({ defaultValues: { title: '' } })
  const { items, day, failed, empty, firstLoad, notSaved, selected, select, newTask } = space
  const { focusList, listFocus } = space
  const details = useDetailsFocus(selected?.id ?? null, visit, focusList)
  const noItems = items?.length === 0
  const addButton = useRef<HTMLButtonElement>(null)
  /** The visit the form was opened or used in: choosing a list below 1080 px shows the list. */
  const [formVisit, setFormVisit] = useState(visit)
  const formClosed = useRef(false)
  const openForm = () =>
    space.afterTitle(() => {
      setFormVisit(visit)
      newTask.open()
    })
  useCommandKey('n', openForm)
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
  // A task found by the search opens once its list shows it.
  const { found, foundOpened } = space
  const revealed = useRef(true)
  const { open: openDetails } = details
  const selectedId = selected?.id
  useEffect(() => {
    if (found === null || found !== selectedId) return
    openDetails(found)
    foundOpened()
    revealed.current = false
  }, [found, selectedId, openDetails, foundOpened])
  // Its row may be far down the list, which may also come later than the details.
  const { trigger } = details
  useLayoutEffect(() => {
    if (revealed.current || !trigger.current) return
    revealed.current = true
    trigger.current.scrollIntoView({ block: 'nearest' })
  })
  const { project, projects, labels } = space
  /** «Восстановить» of the project takes the focus once its menu has archived it. */
  const [archivedHere, setArchivedHere] = useState(false)
  const bannerFocused = useCallback(() => setArchivedHere(false), [])
  const { near, takes } = space.notice.notice ?? {}
  /** The undo takes the task of the details away, so there is nothing to go back to in them. */
  const detailsGo =
    takes !== undefined && (selected?.taskId === takes || selected?.parent?.taskId === takes)
  const notice = !(near === 'sidebar' && !sidebarHidden) && (
    <AppNotice
      notice={space.notice}
      // The details stay where they took the place of the list.
      focusBack={
        details.inDetails && selectedId && !detailsGo ? () => openDetails(selectedId) : focusList
      }
    />
  )
  function closeForm() {
    formClosed.current = true
    details.close()
    newTask.close()
  }
  // The form gives the focus back to the row of the task selected before it.
  useLayoutEffect(() => {
    if (newTask.shown || !formClosed.current) return
    formClosed.current = false
    const back = details.trigger.current ?? addButton.current
    back?.focus()
  }, [newTask.shown, details.trigger])
  /** Opens the details of a task or of a subtask, which then shows under its task. */
  const openTask = (item: TaskListItem) =>
    space.afterTitle(() => {
      newTask.close()
      select(item)
      details.open(item.id)
    })
  /** The task of the selected subtask: from the list if that has it. */
  const parentRow = items?.find(({ id }) => id === selected?.parent?.id) ?? null
  const parent = parentRow ?? (selected && parentOf(selected))
  // Without its own row a subtask has the one of its task to go back to.
  const hasRow =
    parentRow === null ||
    (childrenShown(parentRow, expanded)?.open &&
      parentRow.children.some(({ id }) => id === selected?.id))
  const focusRow = hasRow ? selected?.id : parentRow.id
  /** The task whose button took the place of the one of its subtask just deleted, and when. */
  const uncovered = useRef<{ id: string; at: number } | null>(null)
  const detailsOf = (item: TaskListItem) => ({
    ref: item.id === focusRow ? details.trigger : null,
    selected: item.id === selected?.id,
    open: () => openTask(item),
  })
  const row = (item: TaskListItem) => {
    const subtasks = childrenShown(item, expanded)
    return (
      <Fragment key={item.id}>
        {taskRow(item, subtasks)}
        {subtasks?.open && (
          <div role="group" aria-label={'Подзадачи: ' + item.title}>
            {item.children.map((child) => (
              <SubtaskRow
                key={child.id}
                data-task-id={child.id}
                subtask={child}
                readOnly={isArchived(child)}
                onCompletedChange={(completed) => void space.setCompleted(child.id, completed)}
                details={detailsOf(child)}
              />
            ))}
          </div>
        )}
      </Fragment>
    )
  }
  const taskRow = (item: TaskListItem, subtasks: ReturnType<typeof childrenShown>) => (
    <TaskRow
      data-task-id={item.id}
      // A deleted subtask is a row of its own, with its path.
      title={pathLabel(item)}
      progress={item.progress}
      subtasks={subtasks && { ...subtasks, onToggle: () => expand(item.taskId, !subtasks.open) }}
      contextOnly={item.contextOnly}
      priority={item.priority}
      project={rowProject(list, item)}
      labels={item.labels}
      readOnly={isArchived(item)}
      completed={item.completed}
      onCompletedChange={(completed) => void space.setCompleted(item.id, completed)}
      skip={
        isOfWeek(item)
          ? {
              on: item.skipped,
              set: (skipped) =>
                void (skipped ? space.skipFromRow(item) : space.setSkipped(item.id, false)),
              onLeave: space.leavesSkipped(item) ? focusList : null,
            }
          : null
      }
      day={item.scheduledOn}
      today={day}
      minutes={item.plannedTime}
      series={item.series}
      completedAt={rowCompletedAt(list, filter, item)}
      deleted={
        item.deletedAt === null
          ? null
          : {
              at: item.deletedAt,
              problem: restoreProblem(item),
              restore: async () => {
                // The row goes away with its button.
                if (await space.restore.run(item)) focusList()
              },
            }
      }
      delivery={item.delivery}
      details={detailsOf(item)}
    />
  )
  return (
    <>
      <NoticeStatus notice={space.notice} />
      <main data-task-list="" className="workspace">
        <ListHeading
          addTask={{ ref: addButton, open: openForm }}
          onArchived={() => setArchivedHere(true)}
        />
        <div className="desk-content">
          {project?.archived && (
            <ArchiveBanner
              project={project}
              projects={projects}
              takesFocus={archivedHere}
              onFocused={bannerFocused}
              onRestored={focusList}
            />
          )}
          {hasQuickAdd(list, project) && <QuickAdd space={space} draft={draft} />}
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
          {failed && <ReadError space={space} draft={draft} />}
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
              {notRestored}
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
              {listSections(list, items).map((section) =>
                section.title === null ? (
                  section.items.map(row)
                ) : (
                  <TaskGroup
                    key={section.key}
                    title={section.title}
                    project={section.key === 'overdue' ? undefined : section.project}
                    open={section.open}
                  >
                    {section.items.map(row)}
                  </TaskGroup>
                ),
              )}
            </section>
          )}
        </div>
      </main>
      {details.inDetails && notice}
      {newTask.shown ? (
        <NewTaskForm
          newTask={newTask}
          projects={projects}
          labels={labels}
          today={day}
          open={formVisit === visit}
          onClose={closeForm}
          onCreated={(task) => {
            newTask.close()
            space.created(task)
            details.open(task.id)
          }}
        />
      ) : selected && space.fields ? (
        <TaskDetails
          key={selected.id}
          task={selected}
          today={day}
          fields={space.fields}
          projects={projects.offered}
          labels={labels}
          open={details.inDetails}
          focusRequest={details.focusRequest}
          takeFocus={details.takeFocus}
          setCompleted={(completed) => void space.setCompleted(selected.id, completed)}
          setSkipped={(skipped) => void space.setSkipped(selected.id, skipped)}
          openSubtask={openTask}
          openParent={parent && (() => openTask(parent))}
          markFailed={notSaved.completed?.id ?? null}
          skipFailure={
            notSaved.skipped?.id === selected.id ? skipNotSaved(notSaved.skipped.refusal) : null
          }
          remove={{
            run() {
              // A second press of the same button is not for the task that has come under it.
              const last = uncovered.current
              if (last?.id === selected.id && performance.now() - last.at < repeatedPress) return
              space.afterTitle(async () => {
                if (!(await space.remove.run(selected))) return
                if (parent) {
                  uncovered.current = { id: parent.id, at: performance.now() }
                  // Under a filter that kept the subtask alone the list loses the task too.
                  select(parent, true)
                }
                details.close()
                focusList()
              })
            },
            failed: space.remove.failed === selected.id,
          }}
          discard={{
            async run() {
              if (!(await space.discard.run(selected))) return false
              if (parent) select(parent, true)
              details.close()
              focusList()
              return true
            },
            failed: space.discard.failed === selected.id,
          }}
          restore={{
            run: () => void space.restore.run(selected),
            failed: space.restore.failed === selected.id,
          }}
          onEnter={() => {
            details.enter()
            // The user's choice also while the stored place is not known, when the first task is
            // only shown.
            select(selected)
          }}
          onExit={details.exit}
          onLeave={() => space.afterTitle(details.leave)}
        />
      ) : (
        <NoDetails choose={!failed && items !== null} />
      )}
    </>
  )
}
