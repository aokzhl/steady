import type { TaskList } from '@steady/task-sync'
import {
  emptyListTitle,
  firstLoadTitle,
  hasQuickAdd,
  listSections,
  listTitle,
  quickAddDay,
  type TaskListSection,
} from '@steady/task-sync/task-list'
import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { Alert } from '@/shared/ui/alert'
import { ScreenHeading, useScreenScroll } from '@/shared/ui/screen'
import { spacing } from '@/shared/ui/theme'
import { dateCaption } from '../model/date-caption'
import { useTaskList, type TaskStorage } from '../model/task-list'
import { markFailed, notRestored, TaskDetails } from './task-details'
import { EmptyList, ReadError, TaskGroup, TaskRow, TaskRows } from './task-row'
import { useRestoredTasks, useTasks, type Space } from './tasks-provider'

/** How long after a restored row left the next one may be under the same finger, in ms. */
const rowsMove = 500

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
 * What a list without tasks tells: that they are still to come from Focus, or what it lacks and
 * how to add a task, the first of all or one the list shows with its day.
 */
function emptyList(list: TaskList, today: string, { empty, firstLoad }: TaskStorage) {
  const loading = firstLoadTitle(firstLoad)
  if (loading !== null) return { title: loading, hint: null }
  const title = emptyListTitle(list, empty)
  if (empty && hasQuickAdd(list)) return { title, hint: 'Добавьте первую задачу кнопкой ＋' }
  return { title, hint: quickAddDay(list, today) === null ? null : 'Добавьте задачу кнопкой ＋' }
}

/** The current day above the title of the list; nothing until the current list is known. */
export function ListHeading() {
  const tasks = useRestoredTasks()
  if (!tasks) return null
  const { list, today } = tasks
  return <ScreenHeading caption={dateCaption(today)} title={listTitle(list)} />
}

/** The current list of the guest or an account; nothing until both are known. */
export function TaskListView() {
  const tasks = useRestoredTasks()
  // Another list starts anew: its errors, folded groups and open details are its own.
  return tasks?.space && <OpenList key={tasks.list} space={tasks.space} />
}

/**
 * The list live from the open task space, in its groups, and the details of the task the user
 * opens. Guest tasks have no delivery note.
 */
function OpenList({ space }: { space: Space }) {
  const { list, today } = useTasks()
  const { added, clearAdded } = space
  const scroll = useScreenScroll()
  const { items, day, failed, complete, restore } = useTaskList(
    space.owner,
    list,
    today,
    space.opening,
  )
  const restoredAt = useRef(-Infinity)
  /** A second quick tap would restore the row that moved to the place of the first. */
  function restoreRow(taskId: string) {
    if (restore.isPending || Date.now() - restoredAt.current < rowsMove) return
    restore.mutate(taskId, { onSuccess: () => (restoredAt.current = Date.now()) })
  }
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
        onCompletedChange={(completed) => complete.mutate({ id: item.id, completed })}
        onOpen={() => setOpenId(item.id)}
      />
    ))
  return (
    <>
      {complete.isError && openId === null && <Alert>{markFailed}</Alert>}
      {restore.isError && openId === null && <Alert>{notRestored}</Alert>}
      {unreadable && <ReadError retrying={space.retrying} onRetry={space.retry} />}
      {!unreadable && items?.length === 0 && space.storage && (
        <EmptyList {...emptyList(list, today, space.storage)} />
      )}
      {!unreadable && sections.length > 0 && (
        <View accessibilityLabel={regionNames[list]} style={{ gap: spacing['space-3'] }}>
          {sections.map((section) =>
            section.title === null ? (
              <TaskRows key={section.key}>{rows(section)}</TaskRows>
            ) : (
              <TaskGroup
                key={section.key}
                title={section.title}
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
