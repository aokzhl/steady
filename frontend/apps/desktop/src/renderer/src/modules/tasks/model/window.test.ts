import type { FocusApi } from '@steady/stores'
import { project, today, label, snapshot } from '@steady/stores/testing'
import { asListItem } from '@steady/task-sync/task-list'
import { noFilter } from '@steady/task-sync/list-filter'
import { autorun } from 'mobx'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { created, openWindow } from './fake-window'

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 23, 12) }))
afterEach(() => void vi.useRealTimers())

/** Every task the details showed since the last call. */
function follow(space: Awaited<ReturnType<typeof openWindow>>['space']) {
  const shown: (string | null)[] = []
  autorun(() => void shown.push(space.selection.selectedId))
  return () => shown.splice(0)
}
const item = (id: string) => asListItem('all', today, created(id))

test('the list selects its first task, which stays selected as others come before it', async () => {
  const { space, stores, list } = await openWindow()
  list('report', 'call')
  expect(space.selection.selectedId).toBe('report')
  expect(stores.place.view!.occurrence).toBe('report')
  list('new', 'report', 'call')
  expect(space.selection.selectedId).toBe('report')
  // Its details are read with the list.
  expect(stores.request.occurrence).toBe('report')
})

test('the place that was left opens with its task, and the first one takes its place once it is gone', async () => {
  const { space, list } = await openWindow({ view: { occurrence: 'call' } })
  const shown = follow(space)
  list('report', 'call')
  list('report')
  expect(shown()).toEqual([null, 'call', 'report'])
})

test('the task of the list before does not come up in an empty one as its filter changes', async () => {
  const { window, space, list } = await openWindow()
  list('report', 'call')
  space.select(item('call'))
  window.showList('inbox')
  list()
  const shown = follow(space)
  for (const period of ['today', 'tomorrow', 'next7'] as const) {
    space.list.narrow({ ...noFilter, period })
    list()
  }
  window.showList('all')
  list('gift')
  expect(shown()).toEqual([null, 'gift'])
})

test('nor as lists and filters change faster than they are read', async () => {
  const { window, space, list } = await openWindow({ view: { occurrence: 'call' } })
  list('report', 'call')
  window.showList('today')
  window.showModule('calendar')
  window.showList('inbox')
  const shown = follow(space)
  space.list.narrow({ ...noFilter, period: 'today' })
  space.list.narrow({ ...noFilter, period: 'tomorrow' })
  list()
  space.list.narrow(noFilter)
  list('gift')
  expect(shown()).toEqual([null, 'gift'])
})

test('a task the details showed stays while the list is narrowed', async () => {
  const { space, list } = await openWindow()
  list('report', '>text', 'call')
  space.select(item('text'))
  space.list.narrow({ ...noFilter, period: 'today' })
  const shown = follow(space)
  space.list.narrow({ ...noFilter, period: 'tomorrow' })
  list('report')
  expect(shown()).toEqual(['text', 'report'])
})

test('a held task stays without its row until another list is chosen', async () => {
  const { window, space, list } = await openWindow()
  list('report', 'call')
  space.select(item('call'))
  space.details.hold()
  list('report')
  expect(space.selection.selected?.occurrence.task.title).toBe('call')
  window.showList('today')
  list('report')
  expect(space.selection.selectedId).toBe('report')
})

test('the details give the focus back to the row of the subtask, or of its task while it is folded', async () => {
  const { space, list, stores, ...opened } = await openWindow()
  list('report', '>text', 'call')
  expect([space.list.shown.parent, space.list.shown.focused]).toEqual([null, 'report'])
  // A chosen subtask shows under its task.
  space.select(opened.item('text'))
  expect([space.list.shown.parent?.id, space.list.shown.focused]).toEqual(['report', 'text'])
  stores.place.expand('task-report', false)
  expect(space.list.shown.focused).toBe('report')
})

test('a found task opens before its list has it, by what the search told of it', async () => {
  const { window, space, stores, list } = await openWindow()
  list('report')
  space.openFound({ item: { ...item('gift'), title: 'Подарок' }, opens: 'inbox' })
  expect([window.list, space.found]).toEqual(['inbox', 'gift'])
  expect(space.selection.selected?.occurrence.task.title).toBe('Подарок')
  list('letter', 'gift')
  expect(space.selection.selected?.occurrence).toBe(stores.tasks.occurrence('gift'))
  // From now on it goes with its row.
  list('letter')
  expect(space.selection.selectedId).toBe('letter')
})

test('the Assistant sees the selected task, else the open list or module', async () => {
  const { window, space, stores, send, listOf, list, item: rowOf } = await openWindow()
  expect(space.seen).toEqual({ kind: 'list', id: 'all', name: 'Все задачи' })
  list('report', '>text')
  expect(space.seen).toEqual({ kind: 'task', id: 'task-report', name: 'report' })
  space.select(rowOf('text'))
  expect(space.seen).toEqual({ kind: 'task', id: 'task-text', name: 'report › text' })
  // A project with its period, once nothing of it is selected.
  const projects = [project('studio', 'Студия')]
  send({ ...listOf(), projects })
  window.showList({ project: 'studio' })
  stores.place.narrow({ ...noFilter, period: 'tomorrow' })
  send({ ...listOf(), projects })
  expect(space.seen).toEqual({ kind: 'project', id: 'studio', name: 'Студия · Завтра' })
  window.showModule('report')
  expect(space.seen).toEqual({ kind: 'module', id: 'report', name: 'Отчёт' })
})

test('a task of a card opens where the user is, else in its own list', async () => {
  const { window, space, list, api } = await openWindow({ view: { list: 'today' } })
  list('report')
  space.openTask(item('report'))
  expect([window.list, space.found]).toEqual(['today', 'report'])
  space.openTask(item('gift'))
  expect([window.list, space.found]).toEqual(['all', 'gift'])
  // One that is gone opens nothing.
  expect(await space.openOccurrence('letter')).toBe(false)
  api.readTask.mockResolvedValueOnce({ ...created('letter'), completed: true } as never)
  expect(await space.openOccurrence('letter')).toBe(true)
  expect([window.list, space.found]).toEqual(['completed', 'letter'])
})

test('a created task the list showed before the answer goes with its row all the same', async () => {
  const { space, list } = await openWindow()
  list()
  const adding = await space.create()
  list('draft')
  expect(space.selection.selectedId).toBe('draft')
  adding!.show()
  list('call')
  expect(space.selection.selectedId).toBe('call')
})

test('a deleted task leaves nothing selected, and neither does the subtask that goes with it', async () => {
  const { space, list, api } = await openWindow()
  list('report', '>text', 'call')
  space.select(item('text'))
  expect(space.selection.selected?.parent?.id).toBe('report')
  await space.commands.remove.run(item('report'))
  expect(api.deleteTask).toHaveBeenCalledWith('task-report', false)
  expect(space.selection.selected).toBeNull()
  expect(space.notice.notice?.label).toBe('Задача перемещена в «Удалённые»')
  await space.notice.undo()
  expect(api.restoreTask).toHaveBeenCalledWith('task-report')
  expect(space.notice.notice).toBeNull()
})

test('a command that failed tells it of its task until it is done', async () => {
  const { space, list, api } = await openWindow()
  list('report')
  api.deleteTask.mockRejectedValueOnce(new Error('disk'))
  expect(await space.commands.remove.run(item('report'))).toBe(false)
  expect(space.commands.remove.failureOf('report', 'Не удалось')).toBe('Не удалось')
  expect(space.commands.remove.failureOf('call', 'Не удалось')).toBeNull()
  expect(space.selection.selectedId).toBe('report')
  expect(await space.commands.remove.run(item('report'))).toBe(true)
  expect(space.commands.remove.failed).toBeNull()
})

test('the deletion of the task of the session asks first', async () => {
  const { space, list, sendSession, api } = await openWindow()
  list('report')
  const owner = { task: 'task-report', occurrence: 'report' }
  const session = { id: 's', owner, parent: null, title: 'report' }
  sendSession({ session: session as never })
  const first = space.commands.remove.run(item('report'))
  expect(space.stopping.question).toEqual({ isChild: false, session: 'report' })
  space.stopping.answer(false)
  expect([await first, api.deleteTask.mock.calls.length]).toEqual([false, 0])
  const second = space.commands.remove.run(item('report'))
  space.stopping.answer(true)
  expect(await second).toBe(true)
  expect(api.deleteTask).toHaveBeenCalledWith('task-report', true)
})

test('the session and its settings are followed once, and anew after the Mac wakes up', async () => {
  const fake = await openWindow()
  const focus: FocusApi = fake.storesApi.focus
  let followed = 0
  let begun = 0
  const count =
    <Listener>(follow: (listener: Listener) => () => void) =>
    (listener: Listener) => {
      begun += 1
      followed += 1
      const stop = follow(listener)
      return () => {
        followed -= 1
        stop()
      }
    }
  focus.watchSession = count(focus.watchSession)
  focus.watchSettings = count(focus.watchSettings)
  // From here on the two are counted.
  fake.resume()
  expect([begun, followed]).toEqual([2, 2])
  fake.resume()
  expect([begun, followed]).toEqual([4, 2])
  await fake.space.opening.retry(false)
  expect([begun, followed]).toEqual([6, 2])
  fake.stop()
  fake.resume()
  expect([begun, followed]).toEqual([6, 0])
})

test('the tasks «Фокус» offers select nothing by themselves', async () => {
  const { window, space, stores, list } = await openWindow({ view: { list: 'inbox' } })
  list('report')
  window.showModule('focus')
  list('call', 'report')
  expect([stores.tasks.rows?.length, space.selection.selectedId]).toEqual([2, null])
  expect(stores.request.occurrence).toBeNull()
  window.showModule('tasks')
  expect(space.list.rows).toBeNull()
  list('report')
  expect(space.selection.selectedId).toBe('report')
})

test('a title that is not saved keeps the user at its task', async () => {
  const { window, space, stores, list } = await openWindow()
  list('report', 'call')
  const edit = { save: vi.fn(async () => false), focus: vi.fn() }
  space.details.title.setEdit(edit)
  window.showList('inbox')
  window.showModule('calendar')
  space.openForm()
  space.list.narrow({ ...noFilter, period: 'today' })
  await vi.waitFor(() => expect(edit.focus).toHaveBeenCalledTimes(4))
  expect([window.list, window.module, space.newTask.isShown]).toEqual(['all', 'tasks', false])
  // Another device takes its task out of the list meanwhile.
  list('call')
  expect(space.selection.selectedId).toBe('report')
  edit.save.mockResolvedValue(true)
  window.showList('inbox')
  await vi.waitFor(() => expect(window.list).toBe('inbox'))
  expect(stores.place.visit).toBe(1)
})

test('a new title goes with the revision of the one it replaces', async () => {
  const { space, listOf, send, storesApi } = await openWindow()
  const details = {
    ...{ id: 'report', note: null, pomodoroPlan: null, parentPlan: null, subtasks: [] },
    deliveries: {} as never,
    revisions: { title: 3, schedule: 1, recurrence: 1, note: 1, pomodoroPlan: 1 },
  }
  send(listOf('report', 'call'))
  // Not read yet.
  expect(space.details.titleRevision).toBeUndefined()
  send({ ...listOf('report', 'call'), details })
  expect(space.details.titleRevision).toBe(3)
  await space.details.saveTitle(space.details.task!, ' Отчёт ', 3)
  expect(storesApi.tasks.renameTask).toHaveBeenCalledWith('task-report', 'Отчёт', 3)
  // The revision is not of the new title.
  expect(space.details.titleRevision).toBeUndefined()
  // Nor is it one of another task.
  send({ ...listOf('report', 'call'), details })
  space.select(item('call'))
  expect([space.details.titleRevision, space.details.note]).toEqual([undefined, null])
})

test('a task of another day keeps its details, and tells the move with its undo', async () => {
  const { space, list, api } = await openWindow({ view: { list: 'today' } })
  list('report', 'call')
  const schedule = { day: '2026-12-24', plannedTime: null }
  expect(await space.details.saveSchedule(space.details.task!, schedule, {})).toBe(true)
  list('call')
  expect(space.selection.selectedId).toBe('report')
  const { notice } = space.notice
  expect(notice).toMatchObject({
    moved: 'report',
    undo: { failure: 'Не удалось отменить перенос.' },
  })
  api.undoMove.mockResolvedValueOnce(created('next'))
  await space.notice.undo()
  // The task goes on with another occurrence, and so do its details.
  expect([space.selection.selectedId, space.found]).toEqual(['next', 'next'])
})

test('the groups of a list are drawn anew only with their order, not with a change of a task', async () => {
  const { space, stores, listOf, send } = await openWindow()
  const drawn: string[] = []
  autorun(() => {
    for (const { title, open, rows } of space.list.sections)
      drawn.push([title, open, ...rows.map(({ id }) => id)].join(' '))
  })
  send(listOf('report', 'call'))
  expect(drawn.splice(0)).toEqual(['Входящие 2 report call'])
  const renamed = listOf('report', 'call')
  renamed.tasks[0] = { ...renamed.tasks[0]!, title: 'Отчёт' }
  send(renamed)
  expect(stores.tasks.task('task-report')?.title).toBe('Отчёт')
  expect(drawn).toEqual([])
  await space.rows.setCompleted('call', true)
  expect(drawn.splice(0)).toEqual(['Входящие 1 report call'])
  expect(space.list.count).toBe(2)
})

test('a kept project or label that is gone opens another list', async () => {
  const one = await openWindow({ view: { list: { project: 'gone' } } })
  one.send(snapshot({ projects: [project('home', 'Дом')] }))
  expect(one.window.list).toBe('today')
  const other = await openWindow({ view: { list: { label: 'urgent' } } })
  other.send(snapshot({ labels: [label('urgent', 'срочно')] }))
  expect(other.window.list).toEqual({ label: 'urgent' })
  other.send(snapshot())
  expect(other.window.list).toBe('all')
})

test('a space that could not be read is read anew at the same place', async () => {
  const { space, stores, send, list, api } = await openWindow()
  send(null)
  expect(space.list.isUnreadable).toBe(true)
  api.reopen.mockRejectedValueOnce(new Error('disk'))
  const reading = space.opening.retry(false)
  expect(space.opening.isRunning).toBe(true)
  await reading
  expect([space.opening.isRunning, space.opening.count]).toEqual([false, 1])
  list('report')
  expect([space.list.isUnreadable, stores.tasks.rows?.length]).toEqual([false, 1])
})

test('a space that was closed while it was read anew is not followed any more', async () => {
  const { space, stop, api, requests } = await openWindow()
  let open = () => {}
  api.reopen.mockImplementationOnce(() => new Promise((resolve) => (open = () => resolve())))
  const reading = space.opening.retry(false)
  stop()
  const { length } = requests
  open()
  await reading
  expect(requests.length).toBe(length)
})

const form = async (more?: Parameters<typeof openWindow>[0]) => {
  const opened = await openWindow(more)
  opened.list('report')
  opened.space.openForm()
  await vi.waitFor(() => expect(opened.space.newTask.isReady).toBe(true))
  const type = (title: string) => {
    opened.space.newTask.form.setValue('title', title)
    opened.space.newTask.changed()
  }
  return { ...opened, type, values: () => opened.space.newTask.form.getValues() }
}

test('what is typed for a new task survives its form, the list and the module', async () => {
  const { window, space, api, type, values } = await form({ view: { list: 'today' } })
  expect(values()).toMatchObject({ title: '', day: today })
  type('Макет')
  await vi.waitFor(() => expect(api.draft.save).toHaveBeenCalledOnce())
  space.newTask.close()
  window.showList('inbox')
  window.showModule('calendar')
  space.openForm('2026-12-30')
  await vi.waitFor(() => expect(space.newTask.isReady).toBe(true))
  // The draft goes to the day of «+».
  expect(values()).toMatchObject({ title: 'Макет', day: '2026-12-30' })
  expect([space.newTask.isHere, api.draft.read.mock.calls.length]).toEqual([true, 1])
})

test('a draft that cannot be written is told, and leaving asks about it', async () => {
  const { space, api, type, unsaved } = await form()
  api.draft.save.mockRejectedValue(new Error('disk'))
  type('Макет')
  expect(unsaved.size).toBe(1)
  await vi.waitFor(() => expect(space.newTask.isFailed).toBe(true))
  api.draft.save.mockResolvedValue(undefined)
  expect(await [...unsaved][0]!()).toBe(true)
  expect([space.newTask.isFailed, unsaved.size]).toEqual([false, 0])
})

test('a draft whose write fails after its space closed asks about nothing any more', async () => {
  const { api, type, unsaved, stop } = await form()
  let fail = () => {}
  api.draft.save.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject(new Error('disk')))),
  )
  type('Макет')
  await vi.waitFor(() => expect(api.draft.save).toHaveBeenCalledOnce())
  const writing = [...unsaved][0]!()
  stop()
  expect(unsaved.size).toBe(0)
  fail()
  expect(await writing).toBe(false)
  expect(unsaved.size).toBe(0)
})

test('a draft that cannot be read is read again', async () => {
  const { space, api } = await openWindow()
  api.draft.read.mockRejectedValueOnce(new Error('disk'))
  space.openForm()
  await vi.waitFor(() => expect(space.newTask.isUnreadable).toBe(true))
  space.newTask.open()
  await vi.waitFor(() => expect(space.newTask.isReady).toBe(true))
  expect(space.newTask.isUnreadable).toBe(false)
})

test('a task is created once, and a refusal keeps the form', async () => {
  const { space, api, type } = await form()
  type('Макет')
  api.draft.create.mockRejectedValueOnce(new Error('disk'))
  expect(await space.create()).toBeNull()
  expect(space.newTask.problem).toBe('Не удалось создать задачу. Повторите попытку.')
  const both = await Promise.all([space.create(), space.create()])
  expect(both.map((one) => one?.task.id)).toEqual(['draft', undefined])
  expect(api.draft.create).toHaveBeenCalledTimes(2)
  both[0]!.show()
  expect([space.selection.selectedId, space.notice.notice?.label]).toEqual([
    'draft',
    'Задача создана',
  ])
})

test('a task created for another list opens it, but not once the user has gone on', async () => {
  const { window, space, list, api } = await openWindow({ view: { list: 'today' } })
  list('report')
  api.draft.create.mockResolvedValue(created('gift', { scheduledOn: null }))
  ;(await space.create())!.show()
  expect([window.list, space.selection.selectedId]).toEqual(['inbox', 'gift'])
  const later = await space.create()
  window.showList('today')
  list('report')
  later!.show()
  expect([window.list, space.selection.selectedId]).toEqual(['today', 'report'])
})

/** The quick add line on screen. */
async function line() {
  const opened = await openWindow()
  opened.list('report')
  const { quickAdd } = opened.space.list
  // As the form of React Hook Form is once it was on screen.
  quickAdd.form.reset({ title: '' })
  quickAdd.form.register('title')
  quickAdd.show()
  const type = (title: string) => quickAdd.form.setValue('title', title)
  const answers: ((task: ReturnType<typeof created>) => void)[] = []
  opened.api.createTask.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
  const titles = () => opened.api.createTask.mock.calls.map(([{ title }]) => title)
  return { ...opened, quickAdd, type, answers, titles }
}

test('a second Enter adds no second task, and the next title waits for its turn', async () => {
  const { quickAdd, type, answers, titles, space } = await line()
  type('Хлеб')
  await quickAdd.submit()
  await quickAdd.submit()
  expect(titles()).toEqual(['Хлеб'])
  type('Молоко')
  await quickAdd.submit()
  expect(titles()).toEqual(['Хлеб'])
  answers[0]!(created('bread'))
  await vi.waitFor(() => expect(titles()).toEqual(['Хлеб', 'Молоко']))
  expect([space.selection.selectedId, quickAdd.title]).toEqual(['bread', 'Молоко'])
  type('Сыр')
  answers[1]!(created('milk'))
  await vi.waitFor(() => expect(space.selection.selectedId).toBe('milk'))
  // Without Enter it only stays in the line.
  expect([titles().length, quickAdd.title]).toEqual([2, 'Сыр'])
})

test('a title that was not added stays in the line to be repeated', async () => {
  const { quickAdd, type, api, titles } = await line()
  api.createTask.mockRejectedValueOnce(new Error('disk'))
  type('Хлеб')
  await quickAdd.submit()
  await vi.waitFor(() => expect(quickAdd.isFailed).toBe(true))
  expect(quickAdd.title).toBe('Хлеб')
  await quickAdd.submit()
  expect([quickAdd.isFailed, titles()]).toEqual([false, ['Хлеб', 'Хлеб']])
})

test('a task added as the user left the line takes them nowhere', async () => {
  const { window, quickAdd, type, answers, space, list } = await line()
  const leave = quickAdd.show()
  type('Хлеб')
  await quickAdd.submit()
  window.showList('completed')
  leave()
  list('call')
  answers[0]!(created('bread'))
  await vi.waitFor(() => expect(quickAdd.title).toBe(''))
  expect([space.selection.selectedId, space.notice.notice]).toEqual(['call', null])
})

test('the window without a space goes from place to place all the same', async () => {
  const { firstView } = await import('@steady/task-sync/view-state')
  const { PlaceStore } = await import('@steady/stores')
  const { WindowPlace } = await import('../commons/model/window-place')
  const none = { readViewState: async () => firstView, saveViewState: async () => {} }
  const window = new WindowPlace({
    day: { today, setToday: () => {} },
    place: new PlaceStore(none, firstView),
    ...{ onResumed: () => () => {} },
  })
  expect([window.isRestored, window.list]).toEqual([true, 'today'])
  window.showList('inbox')
  window.showModule('focus')
  expect([window.list, window.module]).toEqual(['inbox', 'focus'])
})
