import { describe, expect, test } from 'vitest'

import type {
  ListContext,
  ListFilter,
  TaskLabel,
  TaskOccurrence,
  TaskProject,
} from '@steady/task-sync'
import {
  chosenLabels,
  filterKey,
  filtersOf,
  noFilter,
  openedFilter,
  withLabel,
  workingFilter,
} from '@steady/task-sync/list-filter'
import {
  emptyListText,
  filterAfterAdding,
  foundCount,
  listAfterAdding,
  listHeading,
  listItems,
  listSections,
  rowCompletedAt,
  rowProject,
  foundLabel,
  taskCountLabel,
} from '@steady/task-sync/task-list'

const today = '2026-12-23'
const label = (name: string): TaskLabel => ({ id: name, name, color: null, createdAt: null })
const [design, urgent, reading] = [label('дизайн'), label('важное'), label('чтение')]
const labels = [design, urgent, reading]
const project = (name: string, archived = false): TaskProject => ({
  id: name,
  name,
  color: null,
  archived,
  createdAt: null,
})
const [studio, home, old] = [project('Студия'), project('Личное'), project('Старый', true)]

type Given = {
  of?: TaskProject
  labels?: TaskLabel[]
  day?: string | null
  done?: true
  children?: TaskOccurrence[]
}
const task = (title: string, given: Given = {}): TaskOccurrence & { createdAt: null } => ({
  id: title,
  taskId: title,
  title,
  completed: given.done ?? false,
  completedAt: given.done ? '2026-12-22T10:00:00Z' : null,
  delivery: { state: 'local' } as const,
  project: given.of ?? null,
  labels: given.labels ?? [],
  scheduledOn: given.day ?? null,
  createdAt: null,
  ...(given.children ? { children: given.children } : {}),
})

/** Labels, projects and days that overlap. */
const tasks = [
  task('A просрочена', { of: studio, labels: [design], day: '2026-12-20' }),
  task('B сегодня', { of: studio, labels: [design, urgent], day: today }),
  task('C завтра', { of: studio, labels: [urgent], day: '2026-12-24' }),
  task('D завтра дома', { of: home, labels: [design, urgent, reading], day: '2026-12-24' }),
  task('E через 5 дней', { of: home, labels: [design], day: '2026-12-28' }),
  task('F через месяц', { labels: [urgent], day: '2027-01-23' }),
  task('G без даты', { of: studio, labels: [design] }),
  task('H без меток', { of: studio }),
  task('I сделана', { of: studio, labels: [design], day: today, done: true }),
  task('J в архиве', { of: old, labels: [design], day: today }),
]
const found = (list: ListContext, filter: Partial<ListFilter> = {}) =>
  listItems(list, today, tasks, { ...noFilter, ...filter }).map(({ title }) => title[0])

const inStudio = { project: 'Студия' }
const withDesign = { label: 'дизайн' }
const labelIds = ['дизайн', 'важное']

describe('the periods', () => {
  test('narrow a project, with the overdue and the completed tasks of today', () => {
    expect(found(inStudio)).toEqual(['A', 'B', 'C', 'G', 'H'])
    expect(found(inStudio, { period: 'today' })).toEqual(['A', 'B', 'I'])
    expect(found(inStudio, { period: 'tomorrow' })).toEqual(['C'])
    expect(found(inStudio, { period: 'next7' })).toEqual(['B', 'I', 'C'])
    expect(found(inStudio, { period: 'undated' })).toEqual(['G', 'H'])
    expect(found(inStudio, { period: 'completed' })).toEqual(['I'])
  })

  test('narrow a label across projects, without the open tasks of an archived one', () => {
    expect(found(withDesign)).toEqual(['A', 'B', 'D', 'E', 'G'])
    expect(found(withDesign, { period: 'today' })).toEqual(['A', 'B', 'I'])
    expect(found(withDesign, { period: 'tomorrow' })).toEqual(['D'])
    expect(found(withDesign, { period: 'next7' })).toEqual(['B', 'I', 'D', 'E'])
    expect(found(withDesign, { period: 'undated' })).toEqual(['G'])
    expect(found(withDesign, { period: 'completed' })).toEqual(['I'])
  })
})

describe('the labels', () => {
  test('are any of the chosen ones by default, and all of them when asked', () => {
    expect(found('all', { labels: labelIds })).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'])
    expect(found('all', { labels: labelIds, match: 'all' })).toEqual(['B', 'D'])
    expect(found('completed', { labels: ['важное'] })).toEqual([])
    expect(found('inbox', { labels: ['важное'] })).toEqual(['F'])
  })

  test('narrow together with a project and a period', () => {
    const filter = { labels: labelIds, period: 'tomorrow' } as const
    expect(found(inStudio, filter)).toEqual(['C'])
    expect(found(inStudio, { ...filter, match: 'all' })).toEqual([])
    expect(found(inStudio, { labels: labelIds, match: 'all' })).toEqual(['B'])
  })

  test('widen or narrow the list of a label, whose own label always counts', () => {
    expect(found(withDesign, { labels: ['важное'] })).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'])
    expect(found(withDesign, { labels: ['важное'], match: 'all' })).toEqual(['B', 'D'])
    expect(chosenLabels(withDesign, { ...noFilter, labels: ['важное', 'дизайн'] })).toEqual(
      labelIds,
    )
  })
})

test('a task whose subtask alone matches is only context: neither counted nor a result', () => {
  const parent = task('Родитель', {
    labels: [urgent],
    children: [task('Шаг', { labels: [design] })],
  })
  const both = task('Сама', { labels: [design], children: [task('Шаг', { labels: [design] })] })
  const neither = task('Нет', { children: [task('Шаг', { labels: [urgent] })] })
  const items = listItems('all', today, [parent, both, neither], {
    ...noFilter,
    labels: ['дизайн'],
  })
  expect(items.map(({ title, contextOnly }) => [title, contextOnly])).toEqual([
    ['Родитель', true],
    ['Сама', false],
  ])
  expect(foundCount(items)).toBe(1)
  expect(listSections('all', items)[0]).toMatchObject({ open: 1 })
  // Nothing is context while no label is chosen, nor in a project the task is not of.
  expect(listItems('all', today, [parent])[0]).toMatchObject({ contextOnly: false })
  expect(listItems(inStudio, today, [parent], { ...noFilter, labels: ['дизайн'] })).toEqual([])
})

test('a list offers only the filters that work in it', () => {
  expect(filtersOf(inStudio, studio)).toEqual({ periods: true, labels: true })
  expect(filtersOf(withDesign)).toEqual({ periods: true, labels: true })
  expect(filtersOf('today')).toEqual({ periods: false, labels: true })
  expect(filtersOf('completed')).toEqual({ periods: false, labels: true })
  expect(filtersOf('deleted')).toEqual({ periods: false, labels: false })
  // An archived project shows all of its tasks.
  expect(filtersOf(inStudio, old)).toEqual({ periods: false, labels: false })

  const filter: ListFilter = { period: 'tomorrow', labels: ['важное', 'удалённая'], match: 'all' }
  const known = { ...filter, labels: ['важное'] }
  expect(workingFilter(filter, inStudio, labels, studio)).toEqual(known)
  expect(workingFilter(known, inStudio, labels, studio)).toBe(known)
  expect(workingFilter(filter, { label: 'важное' }, labels)).toMatchObject({ labels: [] })
  expect(workingFilter(filter, 'all', labels)).toEqual({ ...known, period: 'all' })
  expect(workingFilter(filter, { project: 'Старый' }, labels, old)).toMatchObject({
    period: 'all',
    labels: [],
  })
})

test('a period stays between projects and labels, a shared list begins without filters', () => {
  const filter: ListFilter = { period: 'tomorrow', labels: ['важное'], match: 'all' }
  const kept = { period: 'tomorrow', labels: [], match: 'any' }
  expect(openedFilter(withDesign, filter)).toEqual(kept)
  expect(openedFilter(inStudio, openedFilter(withDesign, filter))).toEqual(kept)
  expect(openedFilter('today', filter)).toEqual(noFilter)
})

test('a label is chosen and given up by the same choice', () => {
  const chosen = withLabel(withLabel(noFilter, 'дизайн'), 'важное')
  expect(chosen.labels).toEqual(labelIds)
  expect(withLabel(chosen, 'дизайн').labels).toEqual(['важное'])
  // The order of the choice does not make another list.
  expect(filterKey(chosen)).toBe(filterKey({ ...chosen, labels: ['важное', 'дизайн'] }))
  expect(filterKey(chosen)).not.toBe(filterKey({ ...chosen, match: 'all' }))
  expect(filterKey({ ...noFilter, match: 'all' })).toBe(filterKey(noFilter))
})

/** What the open lists of the tests are of. */
const subject = { project: studio, labels }

test('the heading names the project or the label, the period and the labels', () => {
  const words = (list: ListContext, filter: Partial<ListFilter> = {}) => {
    const heading = listHeading(list, { ...noFilter, ...filter }, subject)
    return [heading.title, ...heading.narrowed].join(' · ')
  }
  expect(words(inStudio, { period: 'tomorrow', labels: labelIds, match: 'all' })).toBe(
    'Студия · Завтра · #дизайн и #важное',
  )
  expect(words(inStudio, { period: 'undated' })).toBe('Студия · Без даты')
  expect(words(withDesign)).toBe('#дизайн')
  expect(words(withDesign, { labels: ['важное'], period: 'today' })).toBe(
    '#дизайн или #важное · Сегодня',
  )
  expect(words('all', { labels: ['важное'] })).toBe('Все задачи · #важное')
  expect(words('today')).toBe('Сегодня')
  // Neither is read yet.
  expect(listHeading(inStudio, noFilter, { labels: [] }).title).toBe('Проект')
  expect(listHeading(withDesign, noFilter, { labels: [] }).title).toBe('Метка')
})

test('an empty storage, an empty period and labels without tasks read differently', () => {
  const tomorrow = { ...noFilter, period: 'tomorrow' } as const
  const byLabel = { ...tomorrow, labels: ['чтение'] }
  expect(emptyListText(inStudio, byLabel, subject, true)).toMatchObject({
    title: 'Задач пока нет',
    reset: false,
  })
  expect(emptyListText(inStudio, tomorrow, subject)).toMatchObject({
    title: 'Завтра: задач нет',
    reset: false,
  })
  expect(emptyListText(inStudio, byLabel, subject)).toEqual({
    title: 'Нет задач по выбранным фильтрам',
    hint: 'Измените метки или период',
    reset: true,
  })
  expect(emptyListText('today', { ...noFilter, labels: ['чтение'] }, subject)).toMatchObject({
    hint: 'Измените метки',
    reset: true,
  })
  expect(emptyListText(withDesign, noFilter, subject).title).toBe('Здесь пока пусто')
  // A label deleted meanwhile narrows nothing, nor does a filter kept from another list.
  const gone = { ...noFilter, labels: ['удалённая'] }
  expect(emptyListText('all', gone, subject)).toMatchObject({ title: 'Здесь пока пусто' })
  expect(emptyListText('deleted', byLabel, subject)).toMatchObject({ reset: false })
  expect(emptyListText({ project: 'Старый' }, byLabel, { labels, project: old }).title).toBe(
    'Здесь пока пусто',
  )
})

test('the number of the found tasks agrees with its word', () => {
  expect([foundLabel(21, false), foundLabel(100, true)]).toEqual(['21 задача', '100+ задач'])
  expect([0, 1, 2, 5, 11, 13, 21, 104, 112].map(taskCountLabel)).toEqual([
    '0 задач',
    '1 задача',
    '2 задачи',
    '5 задач',
    '11 задач',
    '13 задач',
    '21 задача',
    '104 задачи',
    '112 задач',
  ])
})

test('adding a task gives up only the filters that would hide it', () => {
  const added = task('Новая', { of: studio, labels: [design] })
  const after = (list: ListContext, filter: Partial<ListFilter>, given = added) => [
    listAfterAdding(list, today, given, { ...noFilter, ...filter }, subject),
    filterAfterAdding(list, today, given, { ...noFilter, ...filter }, subject),
  ]
  expect(after(inStudio, { labels: ['дизайн'] })).toEqual([
    inStudio,
    { ...noFilter, labels: ['дизайн'] },
  ])
  expect(after(inStudio, { period: 'tomorrow', labels: ['дизайн'] })).toEqual([
    inStudio,
    { ...noFilter, labels: ['дизайн'] },
  ])
  expect(after(inStudio, { period: 'undated', labels: ['важное'] })).toEqual([
    inStudio,
    { ...noFilter, period: 'undated' },
  ])
  expect(after(inStudio, { period: 'tomorrow', labels: ['важное'] })).toEqual([inStudio, noFilter])
  // «Любая» with another label shows a task that has only that one: the list stays as it is.
  const wider = { labels: ['важное'] }
  expect(after(withDesign, wider, task('С важной', { labels: [urgent] }))).toEqual([
    withDesign,
    { ...noFilter, ...wider },
  ])
  // A label deleted meanwhile hides nothing, so nothing is given up.
  expect(after('inbox', { labels: ['удалённая'] }, task('Любая'))).toEqual([
    'inbox',
    { ...noFilter, labels: ['удалённая'] },
  ])
  // Without the label of the list the task goes to «Входящие».
  expect(after(withDesign, { period: 'undated' }, task('Без метки'))).toEqual(['inbox', noFilter])
})

test('a completed task shows the moment of its mark where the marks order the list', () => {
  const done = listItems(inStudio, today, tasks, { ...noFilter, period: 'completed' })[0]!
  expect(rowCompletedAt('completed', noFilter, done)).toBe('2026-12-22T10:00:00Z')
  expect(rowCompletedAt(inStudio, { ...noFilter, period: 'completed' }, done)).toBe(
    '2026-12-22T10:00:00Z',
  )
  expect(rowCompletedAt(inStudio, { ...noFilter, period: 'today' }, done)).toBeNull()
  expect(rowCompletedAt('today', noFilter, done)).toBeNull()
})

test('the list of a label names the projects of its tasks, the one of a project does not', () => {
  const [item] = listItems(withDesign, today, tasks)
  expect(rowProject(withDesign, item!)).toEqual(studio)
  expect(rowProject(inStudio, item!)).toBeNull()
  expect(listSections(withDesign, [item!])).toMatchObject([{ key: 'flat', title: null }])
})
