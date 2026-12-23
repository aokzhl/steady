import { describe, expect, test } from 'vitest'

import type { SearchResults, TaskSearch, TaskSpace } from '@steady/task-sync'
import { noFilter } from '@steady/task-sync/list-filter'
import { pathLabel } from '@steady/task-sync/subtask'
import { emptySearchText, moreResultsLabel, searchLimit } from '@steady/task-sync/task-search'
import { accountA, accountB, testSpaces } from './tooling/test-spaces.ts'
import { detailsOf, ticking } from './tooling/watches.ts'

const today = '2026-12-23'
const { open, databaseOf } = testSpaces()

const search = (tasks: TaskSpace, query: string, more: Partial<TaskSearch> = {}) =>
  tasks.searchTasks({ query, list: 'all', filter: noFilter, today, everywhere: false, ...more })
/** The paths of the results, with the list each one opens if the open one does not show it. */
const found = ({ results }: SearchResults) =>
  results.map(({ item, opens }) => [pathLabel(item), opens])
const paths = async (...of: Parameters<typeof search>) =>
  (await search(...of)).results.map(({ item }) => pathLabel(item))

describe.each(['guest', accountA])('the search of %s', (owner) => {
  test('finds a word of a title or of a formatted note whatever its case', async () => {
    const tasks = open(owner, ticking())
    const layout = await tasks.createTask({ title: 'Подготовить ЭКРАН', day: today })
    await tasks.setNote(
      layout.taskId,
      'Две **верс**ии\n- проверить ==Контраст==\n[бриф](https://a.b)',
    )
    await tasks.createTask({ title: 'Йога', day: today })
    expect(await paths(tasks, 'экран')).toEqual(['Подготовить ЭКРАН'])
    expect(await paths(tasks, '  КОНТРАСТ ')).toEqual(['Подготовить ЭКРАН'])
    // Neither the format, nor a new line, nor the way «й» is composed is in the way.
    expect(await paths(tasks, 'версии проверить')).toEqual(['Подготовить ЭКРАН'])
    expect(await paths(tasks, 'ЙОГ'.normalize('NFD'))).toEqual(['Йога'])
    // People type «е» for «ё».
    await tasks.createTask({ title: 'Ещё раз', day: null })
    expect(await paths(tasks, 'еще')).toEqual(['Ещё раз'])
    expect(await paths(tasks, 'ЕЩЁ')).toEqual(['Ещё раз'])
    // Not across the title and the note.
    for (const query of ['**', 'https', 'нет такого', 'экран две'])
      expect(await search(tasks, query)).toEqual({ results: [], total: 0 })
    // Without a query it is everything it looks through.
    expect(await paths(tasks, ' ')).toEqual(['Подготовить ЭКРАН', 'Йога', 'Ещё раз'])
    // What was changed is found at once, and nothing long comes with a result.
    await tasks.setNote(layout.taskId, 'Иначе')
    expect(await paths(tasks, 'контраст')).toEqual([])
    const [result] = (await search(tasks, 'иначе')).results
    expect(result!.item).toMatchObject({ id: layout.id, children: [], group: { kind: 'project' } })
    expect(result!.item).not.toHaveProperty('note')
  })

  test('looks through the open list with its filters, then everywhere', async () => {
    const tasks = open(owner, ticking())
    const studio = await tasks.createProject({ name: 'Студия' })
    const design = await tasks.createLabel({ name: 'дизайн' })
    const own = { project: studio.id, labels: [design.id] }
    await tasks.createTask({ title: 'Макет А', day: today, ...own })
    await tasks.createTask({ title: 'Макет Б', day: null, ...own })
    await tasks.createTask({ title: 'Макет В', day: today, project: studio.id })
    await tasks.createTask({ title: 'Макет Г', day: today })
    const inStudio = { list: { project: studio.id } }
    const filter = { ...noFilter, period: 'today', labels: [design.id] } as const
    expect(await paths(tasks, 'макет', inStudio)).toEqual(['Макет А', 'Макет В', 'Макет Б'])
    expect(await paths(tasks, 'макет', { ...inStudio, filter })).toEqual(['Макет А'])
    // Everywhere, the ones the open list does not show open «Все задачи».
    expect(found(await search(tasks, 'макет', { ...inStudio, filter, everywhere: true }))).toEqual([
      ['Макет А', null],
      ['Макет В', 'all'],
      ['Макет Г', 'all'],
      ['Макет Б', 'all'],
    ])
  })

  test('gives a subtask with its parent, which is no result for it', async () => {
    const tasks = open(owner, ticking())
    const urgent = await tasks.createLabel({ name: 'важное' })
    const parent = await tasks.createTask({ title: 'Макет', day: today })
    const draft = await tasks.addChild(parent.taskId, { title: 'Черновик' })
    await tasks.addChild(parent.taskId, { title: 'Ревью' })
    await tasks.setNote(draft.taskId, 'Версии макета')
    await tasks.setTaskLabel(draft.taskId, urgent.id, true)
    expect(await paths(tasks, 'черн')).toEqual(['Макет › Черновик'])
    expect(await paths(tasks, 'макет')).toEqual(['Макет', 'Макет › Черновик'])
    // Where the parent is only context, it is not looked through.
    const filter = { ...noFilter, labels: [urgent.id] }
    expect(await paths(tasks, 'макет', { filter })).toEqual(['Макет › Черновик'])
    const [result] = (await search(tasks, 'черн', { list: 'tomorrow', everywhere: true })).results
    expect(result).toMatchObject({
      item: { id: draft.id, parent: { taskId: parent.taskId } },
      opens: 'all',
    })
    expect((await detailsOf(tasks, result!.item.id))!.title).toBe('Черновик')
  })

  test('finds done and archived tasks everywhere, and deleted ones in «Удалённые» alone', async () => {
    const tasks = open(owner, ticking())
    const old = await tasks.createProject({ name: 'Старый' })
    const done = await tasks.createTask({ title: 'Шаг готов', day: null })
    const archived = await tasks.createTask({ title: 'Шаг в архиве', day: null, project: old.id })
    const deleted = await tasks.createTask({ title: 'Шаг удалён', day: null })
    await tasks.addChild(deleted.taskId, { title: 'Шаг с ним' })
    const half = await tasks.createTask({ title: 'Шаг выполнен', day: null })
    await tasks.addChild(half.taskId, { title: 'Шаг остался' })
    await tasks.setCompleted(done.id, true)
    await tasks.setCompleted(half.id, true)
    await tasks.deleteTask(deleted.taskId)
    await tasks.archiveProject(old.id)
    expect(await paths(tasks, 'шаг')).toEqual(['Шаг выполнен › Шаг остался', 'Шаг выполнен'])
    const everywhere = await search(tasks, 'шаг', { list: 'inbox', everywhere: true })
    // The open ones first; each opens the list that shows it.
    expect(found(everywhere)).toEqual([
      ['Шаг в архиве', { project: old.id }],
      ['Шаг выполнен › Шаг остался', null],
      ['Шаг выполнен', null],
      ['Шаг готов', 'completed'],
    ])
    expect(everywhere.results[0]!.item.project).toMatchObject({ archived: true })
    expect(await paths(tasks, 'шаг', { list: 'completed' })).toEqual(['Шаг готов'])
    expect(await paths(tasks, 'шаг', { list: { project: old.id } })).toEqual(['Шаг в архиве'])
    expect(await paths(tasks, 'шаг', { list: 'deleted' })).toEqual([
      'Шаг удалён',
      'Шаг удалён › Шаг с ним',
    ])
    expect(archived.project).toMatchObject({ name: 'Старый' })
  })

  test('gives the titles first, then the notes, and the open ones first in both', async () => {
    const tasks = open(owner, ticking())
    const add = async (title: string, note: string | null, done = false) => {
      const task = await tasks.createTask({ title, day: today })
      if (note) await tasks.setNote(task.taskId, note)
      if (done) await tasks.setCompleted(task.id, true)
    }
    await add('Созвон', 'Про отчёт', true)
    for (let index = 0; index < searchLimit; index++) await add('Письмо ' + index, 'Отчёт')
    await add('Отчёт сдан', null, true)
    await add('Отчёт', null)
    const found = await paths(tasks, 'отчёт', { list: 'today' })
    expect(found.slice(0, 3)).toEqual(['Отчёт', 'Отчёт сдан', 'Письмо 0'])
    expect(found).toHaveLength(searchLimit)
    expect(await paths(tasks, 'созвон', { list: 'today' })).toEqual(['Созвон'])
  })

  test('tells about a change once the next search finds it', async () => {
    const tasks = open(owner, ticking())
    const task = await tasks.createTask({ title: 'Макет', day: today })
    expect(await paths(tasks, 'макет')).toEqual(['Макет'])
    const seen: Promise<string[]>[] = []
    const stop = tasks.watchSearched(() => seen.push(paths(tasks, 'черновик')))
    // Not by a command of this space, as a change from another device.
    const table = owner === 'guest' ? 'ps_data_local__tasks' : 'ps_data__tasks'
    await expect
      .poll(async () => {
        await databaseOf(tasks).execute(
          `UPDATE ${table} SET data = json_set(data, '$.title', 'Черновик') WHERE id = ?`,
          [task.taskId],
        )
        return seen.length
      })
      .toBeGreaterThan(0)
    expect(await seen[0]).toEqual(['Черновик'])
    stop()
    // The searches after the later changes end before the space does.
    await Promise.all(seen)
  })

  test('gives nothing after the space closed', async () => {
    const tasks = open(owner)
    await tasks.createTask({ title: 'Макет', day: today })
    // Expected before the space closes: the refusal may come while it still does.
    const refused = expect(paths(tasks, 'макет')).rejects.toThrow('закрыто')
    await tasks.close()
    await refused
  })

  test('gives the first results of many and tells how many there are', async () => {
    const tasks = open(owner, ticking())
    for (let index = 0; index < searchLimit + 3; index++)
      await tasks.createTask({ title: 'Письмо ' + index, day: today })
    const { results, total } = await search(tasks, 'письмо')
    expect([results.length, total]).toEqual([searchLimit, searchLimit + 3])
    expect(moreResultsLabel({ results, total })).toBe('Показаны первые 50 из 53. Уточните запрос.')
    expect(moreResultsLabel({ results, total: results.length })).toBeNull()
  })
})

test('every space looks through its own tasks', async () => {
  const [a, b, guest] = [open(accountA), open(accountB), open('guest')]
  await a.createTask({ title: 'Секрет A', day: today })
  await b.createTask({ title: 'Секрет B', day: today })
  await guest.createTask({ title: 'Секрет гостя', day: today })
  expect(await paths(a, 'секрет', { everywhere: true })).toEqual(['Секрет A'])
  expect(await paths(b, 'секрет', { everywhere: true })).toEqual(['Секрет B'])
  expect(await paths(guest, 'секрет', { everywhere: true })).toEqual(['Секрет гостя'])
})

test('nothing found reads apart from an empty storage', () => {
  const nothing = { title: 'Ничего не найдено', hint: null }
  const inList = { list: 'today', everywhere: false, storageEmpty: false } as const
  expect(emptySearchText({ ...inList, everywhere: true })).toEqual(nothing)
  expect(emptySearchText(inList)).toEqual({
    ...nothing,
    hint: 'В этом списке совпадений нет. Попробуйте искать во всех задачах.',
  })
  const empty = { title: 'Задач пока нет', hint: null }
  expect(emptySearchText({ ...inList, storageEmpty: true })).toEqual(empty)
  // The storage may have deleted tasks alone: these were looked through, and there are no others.
  expect(emptySearchText({ ...inList, list: 'deleted', storageEmpty: true })).toEqual(nothing)
  expect(emptySearchText({ list: 'deleted', everywhere: true, storageEmpty: true })).toEqual(empty)
})
