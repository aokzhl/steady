import type { ListContext, TaskList } from '@steady/task-sync'
import {
  emptyListTitle,
  firstLoadTitle,
  hasQuickAdd,
  isArchived,
  listHeading,
  listKey,
  listLabel,
  listSections,
  listTitle,
  quickAddDay,
  rowProject,
  type TaskListSection,
} from '@steady/task-sync/task-list'
import { noFilter } from '@steady/task-sync/list-filter'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { LabelHeading } from '@/modules/labels'
import { ArchiveBanner, ProjectHeading } from '@/modules/projects'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { Alert } from '@/shared/ui/alert'
import { ScreenHeading, useScreenScroll } from '@/shared/ui/screen'
import { spacing } from '@/shared/ui/theme'
import { dateCaption } from '../model/date-caption'
import { useTaskList, type TaskStorage } from '../model/task-list'
import { markFailed, notRestored, TaskDetails } from './task-details'
import { EmptyList, ReadError, TaskGroup, TaskRow, TaskRows } from './task-row'
import { useRestoredTasks, useTasks, type Space } from './tasks-provider'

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
 * What a list without tasks tells: that they are still to come from Focus, or what it lacks and
 * how to add a task, the first of all or one the list shows with its day.
 */
function emptyList(
  list: ListContext,
  project: Space['project'],
  today: string,
  { empty, firstLoad }: TaskStorage,
) {
  const loading = firstLoadTitle(firstLoad)
  if (loading !== null) return { title: loading, hint: null }
  const title = emptyListTitle(list, empty)
  if (empty && hasQuickAdd(list, project))
    return { title, hint: 'Добавьте первую задачу кнопкой ＋' }
  return { title, hint: quickAddDay(list, today) === null ? null : 'Добавьте задачу кнопкой ＋' }
}

/**
 * The current day above the title of the list, or the heading of its project or label; nothing until
 * the current list is known.
 */
export function ListHeading() {
  const tasks = useRestoredTasks()
  if (!tasks) return null
  const { list, today, space } = tasks
  const caption = dateCaption(today)
  if (listLabel(list) !== null)
    return (
      space?.label && (
        <LabelHeading
          label={space.label}
          labels={space.labels}
          caption={caption}
          title={listHeading(list, noFilter, { labels: space.labels.all ?? [] }).title}
        />
      )
    )
  if (typeof list !== 'string')
    return (
      space && (
        <ProjectHeading
          project={space.project}
          projects={space.projects}
          unreadable={space.unreadable}
        />
      )
    )
  return <ScreenHeading caption={caption} title={listTitle(list)} />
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
  const { list, today } = useTasks()
  const { added, clearAdded, project } = space
  const scroll = useScreenScroll()
  const { items, day, failed, complete, restore } = useTaskList(
    space.owner,
    list,
    today,
    space.opening,
  )
  const onMovingRow = useMovingRows()
  const restoreRow = (taskId: string) =>
    void onMovingRow(() =>
      restore.mutateAsync(taskId).then(
        () => true,
        () => false,
      ),
    )
  const unreadable = failed || space.unreadable
  const [openId, setOpenId] = useState<string | null>(null)
  const [folded, setFolded] = useState<readonly string[]>([])
  const opened = items?.find((item) => item.id === openId) ?? null
  const sections = items ? listSections(list, items) : []
  const addedTo = sections.find((section) =>
    section.items.some((item) => item.id === added?.id),
  )?.key
  useEffect(() => scroll.toStart(), [scroll])
  // A task added to a folded group unfolds it.
  if (addedTo !== undefined && folded.includes(addedTo))
    setFolded(folded.filter((key) => key !== addedTo))
  if (addedTo !== undefined && added?.details && openId !== added.id) setOpenId(added.id)
  useEffect(() => {
    if (addedTo === undefined || added === null) return
    // A task added with its title only has no time and is the latest, so it ends its list.
    if (!added.details) scroll.toEnd()
    clearAdded()
  }, [scroll, addedTo, added, clearAdded])
  const rows = (section: TaskListSection) =>
    section.items.map((item) => (
      <TaskRow
        key={item.id}
        title={item.title}
        priority={item.priority ?? null}
        completed={item.completed}
        day={item.scheduledOn}
        today={day}
        minutes={item.plannedTime}
        completedAt={list === 'completed' ? item.completedAt : null}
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
        onCompletedChange={(completed) => complete.mutate({ id: item.id, completed })}
        onOpen={() => setOpenId(item.id)}
      />
    ))
  return (
    <>
      <ArchiveBanner project={project} projects={space.projects} />
      {complete.isError && openId === null && <Alert>{markFailed}</Alert>}
      {restore.isError && openId === null && <Alert>{notRestored}</Alert>}
      {unreadable && <ReadError retrying={space.retrying} onRetry={space.retry} />}
      {!unreadable && items?.length === 0 && space.storage && (
        <EmptyList {...emptyList(list, project, today, space.storage)} />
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
      {openId !== null && (
        <TaskDetails
          key={openId}
          id={openId}
          listed={opened}
          space={space}
          today={today}
          complete={complete}
          restore={restore}
          // Another task may be open by the time this one is written.
          onClose={() => setOpenId((shown) => (shown === openId ? null : shown))}
        />
      )}
    </>
  )
}
