import {
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { CircleAlert, Hash, Plus, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useForm, useFormState } from 'react-hook-form'
import type { SpaceStore } from '@steady/stores'
import { quickAddContext } from '@steady/task-sync/task-list'
import { titleProblem } from '@steady/task-sync/task-title'
import { ProjectDot } from '@/modules/projects'
import type { ListedRecord, TaskProject } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Fold, Rows, Swap } from '@/shared/ui/motion'
import type { ListSpace } from '../model/list-space'
import type { OpenList } from '../model/open-list'
import { useWindowPlace } from '../../commons/model/place-context'
import { markNotSaved, notRestored } from '../../commons/model/problems'
import { ListRow } from './list-row'

/**
 * The quick add line: Enter adds the task with the day of the list and Escape clears the line. The
 * new task is selected, in «Входящие» if the list does not show it, and the line keeps the focus.
 */
export const QuickAdd = observer(function QuickAdd({ open }: { open: OpenList }) {
  const { list, today } = useWindowPlace()
  const { quickAdd, quickLabel } = open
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
                open.withoutLabel()
                form.current?.querySelector('input')?.focus()
              }}
            >
              <X aria-hidden />
            </button>
          </span>
        )}
        <span className="quick-context">{quickAddContext(list, today, open.project)}</span>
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
export const ReadError = observer(function ReadError({
  space: { opening, list },
}: {
  space: Pick<ListSpace, 'opening' | 'list'>
}) {
  return (
    <div className="empty-state read-error">
      <CircleAlert aria-hidden />
      <h2 role="alert">Не удалось открыть задачи</h2>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        // The button keeps the focus while the space opens, for another try.
        aria-disabled={opening.isRunning}
        onClick={() => {
          if (!opening.isRunning) void opening.retry(list.quickAdd.title.trim() !== '')
        }}
      >
        Повторить
      </Button>
    </div>
  )
})

/** More rows than a window shows at once. */
const rowsAtOnce = 40
const noRows: ReadonlySet<string> = new Set()

/**
 * Which rows of a long list only keep their place at first, so that the list shows and takes the clicks
 * before all of it is drawn: neither the first ones, nor the ones around the selected task, nor those that
 * were there already. The rest come in the background right after.
 */
function useWaitingRows({ list, rows }: Pick<ListSpace, 'list' | 'rows'>) {
  const { sections, shown } = list
  const ids = useMemo(
    () => new Set(sections.flatMap((section) => section.rows.map(({ id }) => id))),
    [sections],
  )
  const drawn = useDeferredValue<ReadonlySet<string>>(ids, noRows)
  if (drawn === ids || ids.size <= rowsAtOnce) return noRows
  const selected = shown.parent?.id ?? rows.marked ?? shown.focused
  const order = [...ids]
  const after = (selected === null ? -1 : order.indexOf(selected)) + 1 + rowsAtOnce
  return new Set(order.slice(after).filter((id) => !drawn.has(id)))
}

/** The rows in their groups. A change of a task draws its own row, and these only once their order changes. */
export const ListRows = observer(function ListRows({
  space,
  trigger,
  openTask,
}: { space: ListSpace } & Pick<ComponentProps<typeof ListRow>, 'trigger' | 'openTask'>) {
  const { list, filter } = useWindowPlace()
  const { sections, rowsOf, day, shown } = space.list
  const waiting = useWaitingRows(space)
  const row = (own: ListedRecord) => (
    <ListRow
      key={own.id}
      row={own}
      waits={waiting.has(own.id)}
      today={day}
      {...{ space, shown, list, filter, trigger, openTask }}
    />
  )
  return (
    <Swap of={rowsOf}>
      <Rows of={rowsOf}>
        {sections.map(({ key, title, project, open, rows }) =>
          title === null ? (
            rows.map(row)
          ) : (
            <Fold key={key} id={key}>
              <TaskGroup
                title={title}
                project={key === 'overdue' ? undefined : project}
                open={open}
                of={rowsOf}
              >
                {rows.map(row)}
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
export const ListEnd = ({ stores, count }: { stores: SpaceStore; count: number }) => {
  const end = useRef<HTMLDivElement>(null)
  // Also with each new part: it may be shorter than the window.
  useEffect(() => {
    const element = end.current
    if (!element) return
    const observer = new IntersectionObserver(
      ([entry]) => entry?.isIntersecting && stores.showMore(),
      { root: element.closest('.workspace'), rootMargin: readsAhead },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [stores, count])
  return <div ref={end} aria-hidden />
}

/** Why the last commands of the list were not carried out. */
export const ListProblems = observer(function ListProblems({
  space,
  inDetails,
}: {
  space: ListSpace
  /** Whether the user works in the details, which tell the problem of their task. */
  inDetails: boolean
}) {
  const { list } = useWindowPlace()
  const { projects, labels, tasks } = space.stores
  const { failed } = space.commands.restore
  const problems = [
    ['project', projects.problem?.text],
    ['label', labels.problem?.text],
    ['mark', tasks.problem('completed') && markNotSaved],
    ['skip', tasks.problem('skipped')?.text],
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
