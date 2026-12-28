import type { ListContext, ListFilter, TaskList } from '@steady/task-sync'
import {
  emptyListText,
  firstLoadTitle,
  hasQuickAdd,
  listHeading,
  listKey,
  listLabel,
  listProject,
  quickAddDay,
} from '@steady/task-sync/task-list'
import { noFilter } from '@steady/task-sync/list-filter'
import { observer } from 'mobx-react-lite'
import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { LabelHeading } from '@/modules/labels'
import { ArchiveBanner, ProjectHeading } from '@/modules/projects'
import { Appear } from '@/shared/ui/appear'
import { FoldingRows } from '@/shared/ui/fold'
import { LostName } from '@/shared/ui/name-field'
import { ScreenHeading, useScreenScroll } from '@/shared/ui/screen'
import { useShownAgain, whileStale } from '@/shared/lib/shown-again'
import { spacing } from '@/shared/ui/theme'
import { dateCaption } from '../model/date-caption'
import { ListRows, type ListSection } from '../model/list-rows'
import type { OpenSpace, TaskStorage } from '../model/open-space'
import type { ScreenTasks } from '../model/screen-tasks'
import { ListFilters } from './list-filters'
import { ListRow } from './list-row'
import { OpenedDetails, TaskProblems, useOpenTasks } from './task-items'
import { EmptyList, ReadError, TaskGroup, TaskRows } from './task-row'
import { useRestoredTasks, useTasks } from './tasks-provider'

/** More rows than a screen shows at once. */
const rowsAtOnce = 30
/** In place of a row that is not drawn yet, about as high as one. */
const RowPlace = () => <View style={{ height: 56 }} />

const GroupGap = () => <View style={{ height: spacing['space-3'] }} />

/** The name of the list region for assistive technologies. */
const sharedRegions: Record<TaskList, string> = {
  all: 'Все задачи',
  today: 'Задачи на сегодня',
  tomorrow: 'Задачи на завтра',
  next7: 'Задачи на следующие 7 дней',
  inbox: 'Входящие задачи',
  completed: 'Выполненные задачи',
  deleted: 'Удалённые задачи',
}

function regionName(list: ListContext, { project, label }: OpenSpace) {
  if (typeof list === 'string') return sharedRegions[list]
  return listLabel(list) === null
    ? `Задачи проекта «${project?.name ?? ''}»`
    : `Задачи с меткой «${label?.name ?? ''}»`
}

/**
 * What a list without tasks tells: that they are still to come from Focus, what narrows it so, or
 * what it lacks and how to add a task, the first of all or one the list shows with its day.
 */
function emptyList(
  list: ListContext,
  filter: ListFilter,
  { project, stores }: OpenSpace,
  { empty, firstLoad }: TaskStorage,
) {
  const loading = firstLoadTitle(firstLoad)
  if (loading !== null) return { title: loading, hint: null, reset: false }
  const text = emptyListText(list, filter, { project, labels: stores.labels.data ?? [] }, empty)
  if (text.hint !== null) return text
  if (empty && hasQuickAdd(list, project))
    return { ...text, hint: 'Добавьте первую задачу кнопкой ＋' }
  return quickAddDay(list, stores.today) === null
    ? text
    : { ...text, hint: 'Добавьте задачу кнопкой ＋' }
}

/**
 * The current day above the title of the list, or the heading of its project or label, with what
 * narrows it; nothing until the current list is known. `projectSummary` stands under the name of a project.
 */
export const ListHeading = observer(function ListHeading({
  projectSummary,
}: {
  projectSummary?: ReactNode
}) {
  const tasks = useRestoredTasks()
  if (!tasks) return null
  const { list, filter, today, space } = tasks
  const caption = dateCaption(today)
  const { title, narrowed } = listHeading(list, filter, {
    project: space?.project ?? null,
    labels: space?.stores.labels.data ?? [],
  })
  if (listLabel(list) !== null && space?.label)
    return (
      <LabelHeading
        label={space.label}
        caption={caption}
        title={title}
        narrowed={narrowed}
        onRemove={(label) => void space.removeLabel(label)}
      />
    )
  // The name is read a moment after the list is known, unless the file cannot be read.
  if (listLabel(list) !== null && !space?.isUnreadable) return null
  if (listProject(list) !== null)
    return (
      space && (
        <ProjectHeading
          project={space.project}
          narrowed={narrowed}
          summary={projectSummary}
          unreadable={space.isUnreadable}
        />
      )
    )
  return (
    <ScreenHeading caption={caption} title={title} narrowed={narrowed}>
      {/* A name typed in the heading of a list another device took away. */}
      {space && <LostName names={space.stores.labels.names} place="heading" />}
      {space && <LostName names={space.stores.projects.names} place="heading" />}
    </ScreenHeading>
  )
})

/** The current list of the guest or an account; nothing until both are known. */
export const TaskListView = observer(function TaskListView() {
  const tasks = useRestoredTasks()
  // Another list starts anew: its errors, folded groups and open details are its own.
  return tasks?.space && <OpenList key={listKey(tasks.list)} space={tasks.space} />
})

/**
 * The list live from the open task space, in its groups, and the details of the task the user
 * opens. Guest tasks have no delivery note.
 */
const OpenList = observer(function OpenList({ space }: { space: OpenSpace }) {
  const { list, filter, narrow } = useTasks()
  const { added, clearAdded, found, clearFound, project, isUnreadable, storage } = space
  const scroll = useScreenScroll()
  const [shown] = useState(() => new ListRows(space))
  const { rows, sections } = shown
  const tasks = useOpenTasks(space, shown)
  // What was drawn before another module was open is not shown again: the rows draw themselves first.
  const { stale, renew } = useShownAgain()
  useEffect(renew, [renew])
  /** The filter the rows are of: an empty list tells of it until the rows of another one come. */
  const [readFilter, setReadFilter] = useState(filter)
  if (!shown.isNarrowing && readFilter !== filter) setReadFilter(filter)
  /** The screen shown again, after another module, stays where it was. */
  const started = useRef(false)
  useEffect(() => {
    if (!started.current) scroll.toStart()
    started.current = true
  }, [scroll])
  const openedIn = shown.sectionOf(tasks.sheet?.id ?? null)
  const addedIn = shown.sectionOf(added?.id ?? null)
  const foundHere = found?.module === 'tasks' ? found.id : null
  const folded = [openedIn, addedIn].filter((key) => key !== undefined && shown.isFolded(key))
  useEffect(() => {
    // A result of the search opens at once, also while its list is still read.
    if (foundHere !== null) {
      tasks.open(foundHere, true)
      clearFound()
    }
    // A result of the search may be in a folded group, whose row must be there after its details, and a
    // task added to one unfolds it.
    if (folded.length > 0) return folded.forEach((key) => shown.unfold(key!))
    if (addedIn === undefined || added === null) return
    if (added.details) tasks.open(added.id)
    // A task added with its title only has no time and is the latest, so it ends its list.
    else scroll.toEnd()
    clearAdded()
  })
  // A long list shows its first rows and takes the taps before the others are drawn right after them. A
  // task that is to be scrolled to needs all of them at once.
  const [isAwaited] = useState(found !== null || added !== null)
  const isRead = rows !== null
  const isWhole = useDeferredValue(isRead, false) || isAwaited
  const starts = sections.map((_, at) =>
    sections.slice(0, at).reduce((sum, section) => sum + section.rows.length, 0),
  )
  const empty =
    !isUnreadable && rows?.length === 0 && storage
      ? emptyList(list, readFilter, space, storage)
      : null
  return (
    <Appear>
      <View style={[{ gap: spacing['space-4'] }, !isUnreadable && whileStale(stale)]}>
        <ArchiveBanner
          project={project}
          restoring={space.isRestoringProject}
          onRestore={(id) => void space.restoreProject(id)}
        />
        {!isUnreadable && <ListFilters shown={shown} />}
        <TaskProblems tasks={tasks} />
        {isUnreadable && (
          <ReadError retrying={space.isRetrying} onRetry={() => void space.retry()} />
        )}
        {empty && (
          <EmptyList
            title={empty.title}
            hint={empty.hint}
            onReset={empty.reset ? () => narrow(noFilter) : null}
          />
        )}
        {!isUnreadable && sections.length > 0 && (
          <View accessibilityLabel={regionName(list, space)}>
            <FoldingRows between={GroupGap}>
              {sections.map((section, at) => (
                <Section
                  key={section.key}
                  {...{ section, shown, tasks }}
                  drawn={isWhole ? Infinity : rowsAtOnce - starts[at]!}
                />
              ))}
            </FoldingRows>
          </View>
        )}
        <ReadsOn stores={space.stores} />
        <OpenedDetails tasks={tasks} />
      </View>
    </Appear>
  )
})

/** A list of the done tasks that has older ones: they are read as the user comes near its end. */
const ReadsOn = observer(function ReadsOn({ stores }: { stores: OpenSpace['stores'] }) {
  const { onNearEnd } = useScreenScroll()
  const { hasMore } = stores.tasks
  useEffect(
    () => (hasMore ? onNearEnd(() => stores.showMore()) : undefined),
    [hasMore, onNearEnd, stores],
  )
  return null
})

/** A group of the list. Only the one of a changed task is drawn anew, and in it the row of the task. */
const Section = observer(function Section({
  section,
  shown,
  tasks,
  drawn,
}: {
  section: ListSection
  shown: ListRows
  tasks: ScreenTasks
  /** How many of its rows to draw; the others keep their places. */
  drawn: number
}) {
  const { key, title, project, open } = section
  const rows = section.rows.map((row, at) =>
    at < drawn ? (
      <ListRow key={row.id} row={row} shown={shown} actions={tasks.actions} />
    ) : (
      <RowPlace key={row.id} />
    ),
  )
  if (title === null) return <TaskRows>{rows}</TaskRows>
  return (
    <TaskGroup
      title={title}
      project={project}
      open={open}
      expanded={!shown.isFolded(key)}
      onToggle={() => shown.toggle(key)}
    >
      {rows}
    </TaskGroup>
  )
})
