import type { FirstLoad, ListContext, ListFilter, TaskList } from '@steady/task-sync'
import {
  emptyListText,
  firstLoadTitle,
  hasQuickAdd,
  listLabel,
  quickAddDay,
} from '@steady/task-sync/task-list'
import type { ListSpace } from './list-rows'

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

export function regionName(list: ListContext, { project, label }: ListSpace) {
  if (typeof list === 'string') return sharedRegions[list]
  return listLabel(list) === null
    ? `Задачи проекта «${project?.name ?? ''}»`
    : `Задачи с меткой «${label?.name ?? ''}»`
}

/**
 * What a list without tasks tells: that they are still to come from Focus, what narrows it so, or
 * what it lacks and how to add a task, the first of all or one the list shows with its day.
 */
export function emptyList(
  list: ListContext,
  filter: ListFilter,
  { project, stores }: ListSpace,
  { empty, firstLoad }: { empty: boolean; firstLoad: FirstLoad },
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
