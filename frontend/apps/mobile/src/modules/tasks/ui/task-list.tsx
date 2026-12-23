import type { ListContext, ListFilter, TaskList } from '@steady/task-sync'
import {
  emptyListText,
  firstLoadTitle,
  hasQuickAdd,
  isArchived,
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
import { childrenShown } from '@steady/task-sync/subtask'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { Fragment, useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, View } from 'react-native'
import { LabelHeading } from '@/modules/labels'
import { ArchiveBanner, ProjectHeading } from '@/modules/projects'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { Alert } from '@/shared/ui/alert'
import { LostName } from '@/shared/ui/name-field'
import { ScreenHeading, useScreenScroll } from '@/shared/ui/screen'
import { spacing } from '@/shared/ui/theme'
import { dateCaption } from '../model/date-caption'
import { useTaskList, type TaskStorage } from '../model/task-list'
import { ListFilters } from './list-filters'
import { markFailed, notRestored, skipFailed, TaskDetails } from './task-details'
import { ChildRow, EmptyList, ReadError, TaskGroup, TaskRow, TaskRows } from './task-row'
import { useRestoredTasks, useTasks, useWorkingFilter, type Space } from './tasks-provider'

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
 * narrows it; nothing until the current list is known.
 */
export function ListHeading() {
  const tasks = useRestoredTasks()
  if (!tasks) return null
  return <OpenListHeading {...tasks} />
}

function OpenListHeading({ list, filter, today, space }: ReturnType<typeof useTasks>) {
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
  const { list, filter, narrow, expanded, expand, today } = useTasks()
  const working = useWorkingFilter()
  const { added, clearAdded, found, clearFound, project } = space
  const scroll = useScreenScroll()
  const {
    items,
    day,
    filter: readFilter,
    failed,
    complete,
    skip,
    restore,
  } = useTaskList(space.owner, { list, filter }, today, space.opening)
  const moving = useMovingRows()
  const restoreRow = (taskId: string) =>
    void moving.run(() =>
      restore.mutateAsync(taskId).then(
        () => true,
        () => false,
      ),
    )
  /** The task or the subtask the user marked last, until the list came without it. */
  const marked = useRef<string | null>(null)
  function mark(id: string, completed: boolean) {
    if (!moving.still()) return
    marked.current = id
    complete.mutate({ id, completed })
  }
  /** Takes the skip of a week back from its row. */
  function unskip(id: string) {
    if (!moving.still()) return
    skip.mutate(
      { id, skipped: false },
      { onSuccess: () => AccessibilityInfo.announceForAccessibility('Пропуск снят') },
    )
  }
  const listed = items?.flatMap((item) => [item, ...item.children])
  useEffect(() => {
    if (marked.current === null || !listed || listed.some(({ id }) => id === marked.current)) return
    marked.current = null
    moving.moved()
  })
  const unreadable = failed || space.unreadable
  /**
   * Whose details are open; `held` for a task opened from its subtask, which the list may not show.
   * They stay the same ones, `opened` for the first id, when they go on with another day of a series.
   */
  const [details, setDetails] = useState<{ opened: string; id: string; held: boolean } | null>(null)
  const openId = details?.id ?? null
  const open = (id: string, held = false) => setDetails({ opened: id, id, held })
  const [folded, setFolded] = useState<readonly string[]>([])
  const opened = listed?.find((item) => item.id === openId) ?? null
  const sections = items ? listSections(list, items) : []
  const addedTo = sections.find((section) =>
    section.items.some((item) => item.id === added?.id),
  )?.key
  useEffect(() => scroll.toStart(), [scroll])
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
  if (found !== null && openId !== found) open(found, true)
  useEffect(() => {
    if (found !== null) clearFound()
  }, [found, clearFound])
  useEffect(() => {
    if (addedTo === undefined || added === null) return
    // A task added with its title only has no time and is the latest, so it ends its list.
    if (!added.details) scroll.toEnd()
    clearAdded()
  }, [scroll, addedTo, added, clearAdded])
  const rows = (section: TaskListSection) =>
    section.items.map((item) => {
      const shown = childrenShown(item, expanded)
      return (
        <Fragment key={item.id}>
          <TaskRow
            title={item.title}
            parent={item.parent}
            progress={item.progress}
            subtasks={shown && { ...shown, onToggle: () => expand(item.taskId, !shown.open) }}
            contextOnly={item.contextOnly}
            priority={item.priority ?? null}
            completed={item.completed}
            skipped={item.skipped}
            day={item.scheduledOn}
            today={day}
            minutes={item.plannedTime}
            series={item.series}
            completedAt={rowCompletedAt(list, working, item)}
            deleted={
              item.deletedAt === null
                ? null
                : { at: item.deletedAt, restore: () => restoreRow(item.taskId) }
            }
            delivery={item.delivery}
            project={rowProject(list, item)}
            labels={item.labels}
            // A deleted task of an archived project can still be brought back.
            readOnly={isArchived(item)}
            onCompletedChange={(completed) => mark(item.id, completed)}
            onUnskip={() => unskip(item.id)}
            onOpen={() => open(item.id)}
          />
          {shown?.open &&
            item.children.map((child) => (
              <ChildRow
                key={child.id}
                child={child}
                readOnly={isArchived(item)}
                onCompletedChange={(completed) => mark(child.id, completed)}
                onOpen={() => open(child.id)}
              />
            ))}
        </Fragment>
      )
    })
  const empty =
    !unreadable && items?.length === 0 && space.storage
      ? emptyList(list, readFilter, space, today, space.storage)
      : null
  return (
    <>
      <ArchiveBanner project={project} projects={space.projects} />
      {!unreadable && <ListFilters space={space} items={items} />}
      {complete.isError && openId === null && <Alert>{markFailed}</Alert>}
      {skip.isError && openId === null && <Alert>{refusalOf(skip.error) ?? skipFailed}</Alert>}
      {restore.isError && openId === null && <Alert>{notRestored}</Alert>}
      {unreadable && <ReadError retrying={space.retrying} onRetry={space.retry} />}
      {empty && (
        <EmptyList
          title={empty.title}
          hint={empty.hint}
          onReset={empty.reset ? () => narrow(noFilter) : null}
        />
      )}
      {!unreadable && sections.length > 0 && (
        <View accessibilityLabel={regionName(list, space)} style={{ gap: spacing['space-3'] }}>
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
        </View>
      )}
      {details !== null && (
        <TaskDetails
          key={details.opened}
          id={details.id}
          listed={opened}
          space={space}
          today={today}
          complete={complete}
          skip={skip}
          restore={restore}
          // Another task may be open by the time this one is written.
          onClose={() => setDetails((shown) => (shown === details ? null : shown))}
          held={details.held}
          onGoOn={(from, id) =>
            // They may show another task by now.
            setDetails((shown) => (shown?.id === from ? { ...shown, id } : shown))
          }
          onOpenParent={({ id }) => open(id, true)}
        />
      )}
    </>
  )
}
