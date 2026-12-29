import { nearestOpen, withSubtasks, type Series } from './series.ts'
import type { ListFilter } from './list-filter.ts'
import { hasOpen, isOpen } from './subtask.ts'
import {
  asListItem,
  compareCompleted,
  compareListed,
  isArchived,
  isDeleted,
  listItems,
  type ListContext,
  type ListedOccurrence,
  type TaskListItem,
} from './task-lists.ts'

// What the search shows and where a result leads, the same on every client (spec #140, «Поиск»).
// Pure: no database, no platform. `@steady/task-sync/task-search` exports it for every client.

/** What the user looks for with `TaskSpace.searchTasks`. */
export type TaskSearch = {
  /** The words as typed; an empty query finds all it looks through. */
  query: string
  /** The open list with its filter and the current local day. */
  list: ListContext
  filter: ListFilter
  today: string
  /**
   * «Искать во всех задачах»: through every task but the deleted ones, done and archived too. Else
   * through what the open list shows, in «Удалённые» through the deleted ones.
   */
  everywhere: boolean
}

export type SearchResult = {
  /** The task or the subtask, which has its `parent` for `pathLabel`. */
  item: TaskListItem
  /** The list to open with it; null when the open one shows it already. */
  opens: ListContext | null
}

export type SearchResults = {
  /** The first of them, `searchLimit` at most. */
  results: SearchResult[]
  /** How many there are. */
  total: number
}

/** The most results of one search: the user types on rather than reads more. */
export const searchLimit = 50

/**
 * A text as the search compares it: neither its case, nor its spaces and lines, nor the way «й» is
 * composed matter, and «ё» is «е», as people type it; the names of labels tell these two apart.
 * SQLite does not fold the case of Cyrillic.
 */
export function searchKey(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase('ru-RU').replaceAll('ё', 'е')
}

/** What is searched of a task, as `searchKey` makes it. */
export type SearchedText = { title: string; note: string }

/**
 * The list that shows a task whatever is open: the one of its project while that is archived. A subtask
 * is in the one of its task.
 */
export function homeOf(item: TaskListItem): ListContext {
  if (isDeleted(item)) return 'deleted'
  if (!hasOpen(item) && item.parent?.completed !== false) return 'completed'
  return item.project && isArchived(item) ? { project: item.project.id } : 'all'
}

/**
 * What «Искать во всех задачах» looks through: every task but the deleted ones, the open ones first. A series is
 * its nearest open occurrence.
 */
export function everyTask(
  today: string,
  listed: readonly ListedOccurrence[],
  series: readonly Series<ListedOccurrence>[],
): TaskListItem[] {
  const currentOf = (each: Series<ListedOccurrence>) => {
    const nearest = nearestOpen(each, today)
    return nearest ? [withSubtasks(each, nearest)] : []
  }
  return [...listed, ...series.flatMap(currentOf)]
    .filter((task) => !isDeleted(task))
    .sort(
      (a, b) =>
        Number(isOpen(b)) - Number(isOpen(a)) ||
        (a.completed ? compareCompleted(a, b) : compareListed(a, b)),
    )
    .map(({ createdAt: _createdAt, ...task }) => asListItem('all', today, task))
}

/**
 * The results among the listed tasks: the ones with the words in the title, then the ones that have
 * them in the note alone, in both the open ones first, else in the order of their list. So the first
 * `searchLimit` have what the user most likely means. `textOf` gives the searched text of a task by
 * its id. A task that is only context of its subtask is no result. Through all tasks a series is one
 * result, its nearest open occurrence, and so is each subtask of it.
 */
export function findTasks(
  { query, list, filter, today, everywhere }: TaskSearch,
  listed: readonly ListedOccurrence[],
  textOf: (task: string) => SearchedText,
  series: readonly Series<ListedOccurrence>[] = [],
): SearchResults {
  const inList = listItems(list, today, listed, filter, series)
  const places = everywhere ? everyTask(today, listed, series) : inList
  const shown = new Set(inList.flatMap(({ id, children }) => [id, ...children.map((c) => c.id)]))
  const key = searchKey(query.trim())
  /** The groups in their order: 0 and 1 by the title, 2 and 3 by the note; null is no match. */
  const groupOf = (item: TaskListItem) => {
    const { title, note } = textOf(item.taskId)
    if (title.includes(key)) return isOpen(item) ? 0 : 1
    return note.includes(key) ? (isOpen(item) ? 2 : 3) : null
  }
  const groups: SearchResult[][] = [[], [], [], []]
  for (const place of places)
    for (const item of [...(place.contextOnly ? [] : [place]), ...place.children]) {
      const group = groupOf(item)
      if (group !== null)
        groups[group]!.push({ item, opens: shown.has(item.id) ? null : homeOf(place) })
    }
  const results = groups.flat()
  return { results: results.slice(0, searchLimit), total: results.length }
}

/** The heading over the results. */
export const searchHeading = (everywhere: boolean) => (everywhere ? 'Все задачи' : 'Задачи')

/** The command that widens the search, and what tells that there are more results than it gives. */
export const searchEverywhere = 'Искать во всех задачах'
export function moreResultsLabel({ results, total }: SearchResults): string | null {
  if (total <= results.length) return null
  return `Показаны первые ${results.length} из ${total}. Уточните запрос.`
}

/** What an empty result says; an empty storage reads differently from no matches. */
export function emptySearchText({
  list,
  everywhere,
  storageEmpty,
}: Pick<TaskSearch, 'list' | 'everywhere'> & {
  /** Whether the space has no task but deleted ones, see `SpaceSnapshot.empty`. */
  storageEmpty: boolean
}): { title: string; hint: string | null } {
  // «Удалённые» may still have tasks to look through.
  if (storageEmpty && (everywhere || list !== 'deleted'))
    return { title: 'Задач пока нет', hint: null }
  return {
    title: 'Ничего не найдено',
    hint:
      everywhere || storageEmpty
        ? null
        : 'В этом списке совпадений нет. Попробуйте искать во всех задачах.',
  }
}
