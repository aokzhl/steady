import { hasLabel, type TaskLabel } from './label.ts'
import type { ListContext, TaskList } from './task-lists.ts'

// The filters of the workspace (#160; Q7 (#136)): a project or a label is narrowed by a period, and
// every list but «Удалённые» by labels. All of them work together. Which tasks they keep is in
// `inList`. Pure: no database, no platform. `@steady/task-sync/list-filter` exports it for every
// client.

/** A period of a project or a label; `all` is every open task. */
export type Period = 'all' | 'today' | 'tomorrow' | 'next7' | 'undated' | 'completed'

/** The periods that show at once, and the ones under «Ещё». */
export const mainPeriods: readonly Period[] = ['all', 'today', 'tomorrow']
export const morePeriods: readonly Period[] = ['next7', 'undated', 'completed']

export function periodLabel(period: Period): string {
  return {
    all: 'Все',
    today: 'Сегодня',
    tomorrow: 'Завтра',
    next7: 'Следующие 7 дней',
    undated: 'Без даты',
    completed: 'Выполненные',
  }[period]
}

export const isPeriod = (value: unknown): value is Period =>
  [...mainPeriods, ...morePeriods].includes(value as Period)

/** Whether a task needs any of the chosen labels or all of them. */
export type LabelMatch = 'any' | 'all'

export const labelMatches: readonly LabelMatch[] = ['any', 'all']

export const isLabelMatch = (value: unknown): value is LabelMatch =>
  labelMatches.includes(value as LabelMatch)

export function labelMatchName(match: LabelMatch): string {
  return match === 'any' ? 'Любая' : 'Все'
}

/** What narrows the open list. */
export type ListFilter = {
  period: Period
  /**
   * The labels chosen in the filter, by their ids, in the order they were chosen. The label whose
   * list is open is not among them: it always counts, see `chosenLabels`.
   */
  labels: readonly string[]
  match: LabelMatch
}

/** Nothing narrows the list. */
export const noFilter: ListFilter = { period: 'all', labels: [], match: 'any' }

/** The project whose list is open, by its id; null for another list. */
export function listProject(list: ListContext | null): string | null {
  return typeof list === 'object' && list !== null && 'project' in list ? list.project : null
}

/** The label whose list is open, by its id; null for another list. */
export function listLabel(list: ListContext | null): string | null {
  return typeof list === 'object' && list !== null && 'label' in list ? list.label : null
}

/**
 * What the list can be narrowed by. An archived project shows all of its tasks (Q6 (#136)) and has
 * no filters, and neither has «Удалённые».
 */
export function filtersOf(
  list: ListContext,
  project: { archived: boolean } | null = null,
): { periods: boolean; labels: boolean } {
  const labels = list !== 'deleted' && !(listProject(list) !== null && project?.archived)
  return { periods: labels && typeof list !== 'string', labels }
}

/**
 * The part of `filter` that works in `list`: only what the list can be narrowed by, and of the labels
 * only those that are there. So a filter by a label deleted meanwhile is as if it was not chosen, and
 * comes back with the label. The same filter is returned when all of it works.
 */
export function workingFilter(
  filter: ListFilter,
  list: ListContext,
  labels: readonly Pick<TaskLabel, 'id'>[],
  project: { archived: boolean } | null = null,
): ListFilter {
  const { periods, labels: narrowedByLabels } = filtersOf(list, project)
  const own = listLabel(list)
  const known = narrowedByLabels
    ? filter.labels.filter((label) => label !== own && hasLabel(labels, label))
    : []
  const period = periods ? filter.period : 'all'
  if (period === filter.period && known.length === filter.labels.length) return filter
  return { ...filter, period, labels: known }
}

/** Every label that narrows `list`, by its id: the one of the list first, then the chosen ones. */
export function chosenLabels(list: ListContext, filter: ListFilter): readonly string[] {
  const own = listLabel(list)
  return own === null ? filter.labels : [own, ...filter.labels.filter((label) => label !== own)]
}

/** The filter with the label `label` chosen, or without it if it was. */
export function withLabel(filter: ListFilter, label: string): ListFilter {
  const labels = filter.labels.includes(label)
    ? filter.labels.filter((other) => other !== label)
    : [...filter.labels, label]
  return { ...filter, labels }
}

/**
 * The filter a list opens with: a period stays between projects and labels, the chosen labels do not,
 * and a shared list begins without any.
 */
export function openedFilter(list: ListContext, filter: ListFilter): ListFilter {
  return typeof list === 'string' ? noFilter : { ...noFilter, period: filter.period }
}

/** Whether a task with `labels` has the `chosen` ones as `match` asks; without any, every task. */
export function matchesLabels(
  labels: readonly Pick<TaskLabel, 'id'>[],
  chosen: readonly string[],
  match: LabelMatch,
): boolean {
  if (chosen.length === 0) return true
  return match === 'all'
    ? chosen.every((label) => hasLabel(labels, label))
    : chosen.some((label) => hasLabel(labels, label))
}

/**
 * The shared list whose days or completions a period takes; `undated` and `all` have none of their
 * own, they are every open task with and without a day.
 */
export function periodList(period: Period): TaskList {
  return period === 'undated' ? 'all' : period
}

/** A stable key of a filter, for lists that differ only in it; the same for equal ones. */
export function filterKey({ period, labels, match }: ListFilter): string {
  // With one label «любая» and «все» may still differ: the list of a label adds its own.
  return [period, labels.length > 0 ? match : '', ...[...labels].sort()].join('/')
}
