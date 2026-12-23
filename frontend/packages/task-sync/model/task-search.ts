import type { ListFilter } from './list-filter.ts'
import { hasOpen } from './subtask.ts'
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
 * composed matter. SQLite does not fold the case of Cyrillic.
 */
export function searchKey(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase('ru-RU')
}

/** The list that shows a task whatever is open: the one of its project while that is archived. */
function homeOf(item: TaskListItem): ListContext {
  if (!hasOpen(item)) return 'completed'
  return item.project && isArchived(item) ? { project: item.project.id } : 'all'
}

/**
 * The results among the listed tasks, in the order of their list with the subtasks after their
 * parent; everywhere the open tasks go first. `textOf` gives the searched text of a task by its id,
 * as `searchKey` makes it. A task that is only context of its subtask is no result.
 */
export function findTasks(
  { query, list, filter, today, everywhere }: TaskSearch,
  listed: readonly ListedOccurrence[],
  textOf: (task: string) => string,
): SearchResults {
  const inList = listItems(list, today, listed, filter)
  const places = everywhere
    ? listed
        .filter((task) => !isDeleted(task))
        .sort(
          (a, b) =>
            Number(!hasOpen(a)) - Number(!hasOpen(b)) ||
            (hasOpen(a) ? compareListed(a, b) : compareCompleted(a, b)),
        )
        .map(({ createdAt: _createdAt, ...task }) => asListItem('all', today, task))
    : inList
  const shown = new Set(inList.flatMap(({ id, children }) => [id, ...children.map((c) => c.id)]))
  const key = searchKey(query.trim())
  const results = places.flatMap((place) =>
    [...(place.contextOnly ? [] : [place]), ...place.children]
      .filter(({ taskId }) => textOf(taskId).includes(key))
      .map((item) => ({ item, opens: shown.has(item.id) ? null : homeOf(place) })),
  )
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
  everywhere,
  storageEmpty,
}: {
  everywhere: boolean
  /** Whether the space has no task at all, see `TaskSpace.watchEmpty`. */
  storageEmpty: boolean
}): { title: string; hint: string | null } {
  if (storageEmpty) return { title: 'Задач пока нет', hint: null }
  return {
    title: 'Ничего не найдено',
    hint: everywhere ? null : 'В этом списке совпадений нет. Попробуйте искать во всех задачах.',
  }
}
