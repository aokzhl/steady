import type { ListContext, ListFilter, TaskList } from '@steady/task-sync'
import {
  emptyListText,
  firstLoadTitle,
  hasQuickAdd,
  listHeading,
  listKey,
  listLabel,
  listProject,
  listSections,
  quickAddDay,
  rowCompletedAt,
  rowProject,
  type TaskListSection,
} from '@steady/task-sync/task-list'
import { noFilter } from '@steady/task-sync/list-filter'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { LabelHeading } from '@/modules/labels'
import { ArchiveBanner, ProjectHeading } from '@/modules/projects'
import { Appear } from '@/shared/ui/appear'
import { FoldingRows } from '@/shared/ui/fold'
import { LostName } from '@/shared/ui/name-field'
import { ScreenHeading, useScreenScroll } from '@/shared/ui/screen'
import { whileStale } from '@/shared/lib/shown-again'
import { spacing } from '@/shared/ui/theme'
import { dateCaption } from '../model/date-caption'
import { useTaskList, type TaskStorage } from '../model/task-list'
import { ListFilters } from './list-filters'
import { OpenedDetails, TaskItem, TaskProblems, useOpenTasks } from './task-items'
import { EmptyList, ReadError, TaskGroup, TaskRows } from './task-row'
import { useRestoredTasks, useTasks, useWorkingFilter, type Space } from './tasks-provider'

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

function regionName(list: ListContext, { project, label }: Space) {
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
  { project, labels }: Space,
  today: string,
  { empty, firstLoad }: TaskStorage,
) {
  const loading = firstLoadTitle(firstLoad)
  if (loading !== null) return { title: loading, hint: null, reset: false }
  const text = emptyListText(list, filter, { project, labels: labels.all ?? [] }, empty)
  if (text.hint !== null) return text
  if (empty && hasQuickAdd(list, project))
    return { ...text, hint: 'Добавьте первую задачу кнопкой ＋' }
  return quickAddDay(list, today) === null ? text : { ...text, hint: 'Добавьте задачу кнопкой ＋' }
}

/**
 * The current day above the title of the list, or the heading of its project or label, with what
 * narrows it; nothing until the current list is known. `projectSummary` stands under the name of a project.
 */
export function ListHeading({ projectSummary }: { projectSummary?: ReactNode }) {
  const tasks = useRestoredTasks()
  if (!tasks) return null
  return <OpenListHeading {...tasks} projectSummary={projectSummary} />
}

function OpenListHeading({
  list,
  filter,
  today,
  space,
  projectSummary,
}: ReturnType<typeof useTasks> & { projectSummary: ReactNode }) {
  const caption = dateCaption(today)
  const { title, narrowed } = listHeading(list, filter, {
    project: space?.project ?? null,
    labels: space?.labels.all ?? [],
  })
  if (listLabel(list) !== null && space?.label)
    return (
      <LabelHeading
        label={space.label}
        labels={space.labels}
        caption={caption}
        title={title}
        narrowed={narrowed}
      />
    )
  // The name is read a moment after the list is known, unless the file cannot be read.
  if (listLabel(list) !== null && !space?.unreadable) return null
  if (listProject(list) !== null)
    return (
      space && (
        <ProjectHeading
          project={space.project}
          projects={space.projects}
          narrowed={narrowed}
          summary={projectSummary}
          unreadable={space.unreadable}
        />
      )
    )
  return (
    <ScreenHeading caption={caption} title={title} narrowed={narrowed}>
      {/* A name typed in the heading of a list another device took away. */}
      {space && <LostName names={space.labels.names} place="heading" />}
      {space && <LostName names={space.projects.names} place="heading" />}
    </ScreenHeading>
  )
}

/** The current list of the guest or an account; nothing until both are known. */
export function TaskListView() {
  const tasks = useRestoredTasks()
  // Another list starts anew: its errors, folded groups and open details are its own.
  return tasks?.space && <OpenList key={listKey(tasks.list)} space={tasks.space} />
}

/**
 * The list live from the open task space, in its groups, and the details of the task the user
 * opens. Guest tasks have no delivery note.
 */
function OpenList({ space }: { space: Space }) {
  const { list, filter, narrow, expanded, today } = useTasks()
  const working = useWorkingFilter()
  const { added, clearAdded, found, clearFound, project } = space
  const scroll = useScreenScroll()
  const {
    items,
    day,
    filter: readFilter,
    stale,
    failed,
  } = useTaskList(space.owner, { list, filter }, today, space.opening)
  const tasks = useOpenTasks(space, items)
  const { open } = tasks
  const openId = tasks.details?.id ?? null
  const unreadable = failed || space.unreadable
  const [folded, setFolded] = useState<readonly string[]>([])
  const sections = items ? listSections(list, items) : []
  const addedTo = sections.find((section) =>
    section.items.some((item) => item.id === added?.id),
  )?.key
  /** The screen shown again, after another module, stays where it was. */
  const started = useRef(false)
  useEffect(() => {
    if (!started.current) scroll.toStart()
    started.current = true
  }, [scroll])
  // A result of the search may be in a folded group, whose row must be there after its details.
  const openedIn = sections.find((section) =>
    section.items.some(({ id, children }) => [id, ...children.map((c) => c.id)].includes(openId!)),
  )?.key
  if (openedIn !== undefined && folded.includes(openedIn))
    setFolded(folded.filter((key) => key !== openedIn))
  // A task added to a folded group unfolds it.
  if (addedTo !== undefined && folded.includes(addedTo))
    setFolded(folded.filter((key) => key !== addedTo))
  if (addedTo !== undefined && added?.details && openId !== added.id) open(added.id)
  // A result of the search opens at once, also while its list is still read.
  const foundHere = found?.module === 'tasks' ? found.id : null
  if (foundHere !== null && openId !== foundHere) open(foundHere, true)
  useEffect(() => {
    if (foundHere !== null) clearFound()
  }, [foundHere, clearFound])
  useEffect(() => {
    if (addedTo === undefined || added === null) return
    // A task added with its title only has no time and is the latest, so it ends its list.
    if (!added.details) scroll.toEnd()
    clearAdded()
  }, [scroll, addedTo, added, clearAdded])
  const rows = (section: TaskListSection) =>
    section.items.map((item) => (
      <TaskItem
        key={item.id}
        item={item}
        today={day}
        expanded={expanded}
        project={rowProject(list, item)}
        completedAt={rowCompletedAt(list, working, item)}
        actions={tasks.actions}
      />
    ))
  const empty =
    !unreadable && items?.length === 0 && space.storage
      ? emptyList(list, readFilter, space, today, space.storage)
      : null
  return (
    <Appear>
      <View style={[{ gap: spacing['space-4'] }, !unreadable && whileStale(stale)]}>
        <ArchiveBanner project={project} projects={space.projects} />
        {!unreadable && <ListFilters space={space} items={items} />}
        <TaskProblems tasks={tasks} />
        {unreadable && <ReadError retrying={space.retrying} onRetry={space.retry} />}
        {empty && (
          <EmptyList
            title={empty.title}
            hint={empty.hint}
            onReset={empty.reset ? () => narrow(noFilter) : null}
          />
        )}
        {!unreadable && sections.length > 0 && (
          <View accessibilityLabel={regionName(list, space)}>
            <FoldingRows between={GroupGap}>
              {sections.map((section) =>
                section.title === null ? (
                  <TaskRows key={section.key}>{rows(section)}</TaskRows>
                ) : (
                  <TaskGroup
                    key={section.key}
                    title={section.title}
                    project={section.project}
                    open={section.open}
                    expanded={!folded.includes(section.key)}
                    onToggle={() =>
                      setFolded((keys) =>
                        keys.includes(section.key)
                          ? keys.filter((key) => key !== section.key)
                          : [...keys, section.key],
                      )
                    }
                  >
                    {rows(section)}
                  </TaskGroup>
                ),
              )}
            </FoldingRows>
          </View>
        )}
        <OpenedDetails tasks={tasks} space={space} items={items} />
      </View>
    </Appear>
  )
}
