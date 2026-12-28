import type { ActiveSession } from '@steady/task-sync'
import { noFilter } from '@steady/task-sync/list-filter'
import { defaultPlan } from '@steady/task-sync/pomodoro'
import { firstView } from '@steady/task-sync/view-state'
import { expect, test } from 'vitest'
import { PlaceStore } from './index.ts'
import { createFakeSpace, occurrence, row, snapshot, task, today } from './tooling/fake-space.ts'

test('the space is asked only for what is on screen, anew with each place', async () => {
  const { space, requests } = createFakeSpace()
  const stop = space.watch()
  const nothing = { today, list: null, period: null, occurrence: null }
  expect(requests).toEqual([nothing])
  await space.place.restore()
  expect(requests.at(-1)).toEqual({
    ...nothing,
    list: { list: 'today', filter: noFilter, most: 100 },
  })
  space.place.select('o1')
  expect(requests.at(-1)).toMatchObject({ occurrence: 'o1' })
  // The sidebar shows nothing else of the space.
  const before = requests.length
  space.place.toggleSidebar()
  expect(requests).toHaveLength(before)
  space.place.openModule('calendar')
  expect(requests.at(-1)).toMatchObject({
    ...{ list: null, period: { from: '2026-11-30', through: '2027-01-03' } },
  })
  space.setToday('2026-12-24')
  expect(requests.at(-1)?.today).toBe('2026-12-24')
  stop()
  space.place.openModule('tasks')
  expect(requests.at(-1)?.list).toBeNull()
})

test('a client that comes back to the list as it was follows it under another module too', async () => {
  const { space, requests, send } = createFakeSpace({ keepsList: true })
  await space.place.restore()
  const stop = space.watch()
  const open = { list: 'today', filter: noFilter }
  send(snapshot({ list: [] }))
  space.place.openModule('calendar')
  expect(requests.at(-1)).toMatchObject({ list: open, period: { from: '2026-11-30' } })
  send(snapshot({ list: [] }))
  expect(space.tasks.hasRowsOf(space.request)).toBe(true)
  stop()
})

test('«Фокус» has every open task to choose from, whatever list was left', async () => {
  const { space, requests } = createFakeSpace({ view: { ...firstView, list: 'inbox' } })
  await space.place.restore()
  space.watch()
  space.place.openModule('focus')
  expect(requests.at(-1)).toMatchObject({ list: { list: 'all', filter: noFilter }, period: null })
  space.place.openModule('report')
  expect(requests.at(-1)?.list).toBeNull()
})

test('the tasks «Фокус» has read are not taken for the ones of a narrowed list, nor the other way', async () => {
  const filter = { ...noFilter, period: 'today' } as const
  const { space, send } = createFakeSpace({ view: { ...firstView, list: 'all', filter } })
  await space.place.restore()
  space.watch()
  const told = snapshot({ list: [] })
  send(told)
  expect(space.tasks.rows).toEqual([])
  space.place.openModule('focus')
  expect(space.tasks.rows).toBeNull()
  send(told)
  expect(space.tasks.hasRowsOf(space.request)).toBe(true)
  space.place.openModule('tasks')
  expect(space.tasks.rows).toBeNull()
  // Nor while the file cannot be read.
  send(null)
  expect(space.tasks.rows).toBeNull()
})

test('rows of another list are told from the ones of the previous filter', async () => {
  const { space, send } = createFakeSpace()
  await space.place.restore()
  space.watch()
  const { tasks, place } = space
  const now = () => [tasks.hasRowsOf(space.request), tasks.isNarrowing(space.request)]
  expect(now()).toEqual([false, false])
  send(snapshot({ list: [] }))
  expect(now()).toEqual([true, false])
  place.narrow({ ...noFilter, period: 'today' })
  expect(now()).toEqual([true, true])
  place.openList('all')
  expect(now()).toEqual([false, false])
})

test('the calendar keeps its days until the ones of the next month come', async () => {
  const { space, send } = createFakeSpace({ view: { ...firstView, module: 'calendar' } })
  await space.place.restore()
  space.watch()
  expect(space.tasks.isTurning(space.request)).toBe(true)
  send(snapshot({ calendar: { planned: [], undated: [], week: [] } }))
  expect(space.tasks.isTurning(space.request)).toBe(false)
  space.place.moveCalendar({ month: '2027-01' })
  expect([space.tasks.isTurning(space.request), space.tasks.calendar]).toEqual([
    true,
    { planned: [], undated: [], week: [] },
  ])
})

test('the details are of the occurrence that shows, whatever the place has', async () => {
  const { space, requests } = createFakeSpace({ view: { ...firstView, occurrence: 'gone' } })
  await space.place.restore()
  space.watch()
  expect(requests.at(-1)?.occurrence).toBe('gone')
  space.showDetailsOf('first')
  expect(requests.at(-1)?.occurrence).toBe('first')
  space.showDetailsOf(null)
  expect(requests.at(-1)?.occurrence).toBeNull()
})

test('details that were read and are gone are told from the ones still to be read', async () => {
  const { space, send } = createFakeSpace()
  await space.place.restore()
  space.watch()
  space.showDetailsOf('gone')
  expect([space.tasks.details, space.tasks.detailsOf]).toEqual([null, null])
  send(snapshot({ details: null }))
  expect([space.tasks.details, space.tasks.detailsOf]).toEqual([null, 'gone'])
})

test('the place is read once and saved with every move', async () => {
  const { space, api } = createFakeSpace({ view: { ...firstView, list: 'inbox' } })
  const { place } = space
  expect(place.view).toBeNull()
  // The user is faster than the disk.
  place.toggleSidebar()
  await place.restore()
  expect(place.view).toMatchObject({ list: 'inbox', sidebarHidden: true })
  place.openList({ project: 'home' }, 'o1')
  expect([place.view?.occurrence, place.visit]).toEqual(['o1', 1])
  await expect
    .poll(() => api.place.saveViewState.mock.lastCall?.[0])
    .toMatchObject({ list: { project: 'home' }, sidebarHidden: true, occurrence: 'o1' })
  expect(api.place.readViewState).toHaveBeenCalledTimes(1)
})

test('a place that cannot be read opens Today, and is read once the file is back', async () => {
  const { space, api } = createFakeSpace({ view: { ...firstView, list: 'inbox' } })
  api.place.readViewState.mockRejectedValueOnce(new Error('disk'))
  const { place } = space
  await place.restore()
  expect([place.view?.list, place.isKnown]).toEqual(['today', false])
  expect(api.place.saveViewState).not.toHaveBeenCalled()
  await place.restore()
  expect([place.view?.list, place.isKnown]).toEqual(['inbox', true])
})

test('a file opened anew is not mistaken for the one that failed', async () => {
  const { space, api } = createFakeSpace({ view: { ...firstView, list: 'inbox' } })
  let fail = () => {}
  api.place.readViewState.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject(new Error('closed')))),
  )
  const first = space.place.restore()
  const again = space.place.restore()
  fail()
  await Promise.all([first, again])
  expect(space.place.view?.list).toBe('inbox')
})

test('a save that failed goes along with the next one', async () => {
  const { space, api } = createFakeSpace()
  await space.place.restore()
  api.place.saveViewState.mockRejectedValueOnce(new Error('disk'))
  space.place.select('o1')
  space.place.toggleSidebar()
  await expect
    .poll(() => api.place.saveViewState.mock.lastCall?.[0])
    .toEqual({ occurrence: 'o1', sidebarHidden: true })
})

const session: ActiveSession = {
  ...{ id: 'session', tool: 'stopwatch', owner: null, parent: null, project: null, title: null },
  ...{ running: true, activeMs: 0, pomodoro: null, unsaved: false },
} as unknown as ActiveSession

test('the session has the moment it was told at, and says why it was not saved', async () => {
  const { space, api, sendSession } = createFakeSpace()
  const { focus } = space
  focus.watch()
  expect([focus.isKnown, focus.session]).toEqual([false, null])
  sendSession({ session })
  const first = focus.session!
  sendSession(null)
  expect(focus.session).toBe(first)
  sendSession({ session })
  expect(focus.session!.at).toBeGreaterThan(first.at)
  api.focus.changeSession.mockRejectedValueOnce(new Error('disk'))
  expect(await focus.session!.change('pause')).toBe(false)
  expect(focus.problem('session')?.text).toBe('Не удалось сохранить сессию. Повторите попытку.')
  expect(await focus.session!.change('pause')).toBe(true)
  expect([api.focus.changeSession.mock.lastCall, focus.problem('session')]).toEqual([
    ['session', 'pause'],
    null,
  ])
  sendSession({ session: null })
  expect([focus.isKnown, focus.session]).toEqual([true, null])
})

test('a tool that does not start says why', async () => {
  const { space, api } = createFakeSpace()
  expect(await space.focus.start('pomodoro', 'o1')).toBeNull()
  expect(api.focus.startSession).toHaveBeenCalledWith('pomodoro', 'o1', null)
  api.focus.startSession.mockRejectedValueOnce(
    new Error('Error: Уже идёт сессия. Сначала остановите её.'),
  )
  expect(await space.focus.start('stopwatch', null)).toBe('Уже идёт сессия. Сначала остановите её.')
  api.focus.startSession.mockRejectedValueOnce(new Error('disk'))
  expect(await space.focus.start('stopwatch', null)).toBe(
    'Не удалось запустить секундомер. Повторите попытку.',
  )
})

test('the settings of the pomodoros come from the space', async () => {
  const { space, api, sendSettings } = createFakeSpace()
  space.focus.watch()
  sendSettings({ plan: defaultPlan, cycle: 2 })
  expect(space.focus.settings).toEqual({ plan: defaultPlan, cycle: 2 })
  expect(await space.focus.savePlan({ ...defaultPlan, work: 50 })).toBeNull()
  expect(api.focus.savePlan).toHaveBeenCalledWith({ ...defaultPlan, work: 50 })
  api.focus.savePlan.mockRejectedValueOnce(new Error('disk'))
  expect(await space.focus.savePlan(defaultPlan)).toBe(
    'Не удалось сохранить параметры помодоро. Повторите попытку.',
  )
})

test('settings that cannot be read are told, and the ones read before stay', async () => {
  const { space, sendSettings } = createFakeSpace()
  const unwatch = space.focus.watch()
  sendSettings({ plan: defaultPlan, cycle: 2 })
  sendSettings(null)
  expect([space.focus.areSettingsUnreadable, space.focus.settings?.cycle]).toEqual([true, 2])
  unwatch()
  // The file is opened anew: until it answers nothing failed.
  space.focus.watch()
  expect(space.focus.areSettingsUnreadable).toBe(false)
  sendSettings(null)
  sendSettings({ plan: defaultPlan, cycle: 3 })
  expect([space.focus.areSettingsUnreadable, space.focus.settings?.cycle]).toEqual([false, 3])
})

test('the settings of a task are saved over the ones they were opened with, or say why not', async () => {
  const { space, api } = createFakeSpace()
  expect(await space.focus.saveTaskPlan('report', null, 3)).toBeNull()
  expect(api.focus.saveTaskPlan).toHaveBeenCalledWith('report', null, 3)
  api.focus.saveTaskPlan.mockRejectedValueOnce(
    new Error('Error: Задача удалена. Восстановите её, чтобы изменить.'),
  )
  expect(await space.focus.saveTaskPlan('report', defaultPlan, 3)).toBe(
    'Задача удалена. Восстановите её, чтобы изменить.',
  )
  api.focus.saveTaskPlan.mockRejectedValueOnce(new Error('disk'))
  expect(await space.focus.saveTaskPlan('report', defaultPlan, 3)).toBe(
    'Не удалось сохранить параметры помодоро. Повторите попытку.',
  )
})

test('a second press while the cycle is being reset resets nothing more', async () => {
  const { space, api } = createFakeSpace()
  let fail = () => {}
  api.focus.resetCycle.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject(new Error('disk')))),
  )
  const first = space.focus.resetCycle()
  expect(await space.focus.resetCycle()).toBeNull()
  expect(api.focus.resetCycle).toHaveBeenCalledOnce()
  fail()
  expect(await first).toBe('Не удалось сбросить цикл. Повторите попытку.')
  expect(await space.focus.resetCycle()).toBeNull()
  expect(api.focus.resetCycle).toHaveBeenCalledTimes(2)
})

test('a session told a while ago has gone on since', () => {
  const { space, sendSession } = createFakeSpace()
  space.focus.watch()
  sendSession({ session })
  const { at } = space.focus.session!
  // The clock of the test goes on by one with each look.
  sendSession({ session, passed: 5000 })
  expect(space.focus.session!.at).toBe(at + 1 - 5000)
})

test('a typed name of the profile stays until it is saved', async () => {
  const { space, api, sendProfile } = createFakeSpace()
  const { profile } = space
  profile.watch()
  sendProfile({ name: 'Айгерим', delivery: { state: 'confirmed' }, revision: 4 })
  profile.type('Айка')
  // Another device changes it meanwhile.
  sendProfile({ name: 'Гера', delivery: { state: 'confirmed' }, revision: 5 })
  expect(profile.name).toBe('Айка')
  expect([profile.savedName, profile.isTyped]).toEqual(['Гера', true])
  api.profile.setName.mockRejectedValueOnce(new Error('disk'))
  expect(await profile.save(false)).toBe(false)
  expect([profile.name, profile.problem]).toEqual([
    'Айка',
    'Не удалось сохранить имя. Повторите попытку.',
  ])
  expect(await profile.save(false)).toBe(true)
  expect(api.profile.setName).toHaveBeenLastCalledWith('Айка', 4)
  expect([profile.name, profile.isTyped]).toEqual(['Гера', false])
})

test('a profile that cannot be read says so and keeps the one read before', () => {
  const { space, sendProfile } = createFakeSpace()
  const { profile } = space
  profile.watch()
  const known = { name: 'Айгерим', delivery: { state: 'confirmed' }, revision: 4 } as const
  sendProfile(known)
  sendProfile(null)
  expect([profile.isUnreadable, profile.wrong, profile.name]).toEqual([true, null, 'Айгерим'])
  expect(profile.problem).toBe('Не удалось прочитать имя профиля.')
  sendProfile(known)
  expect([profile.isUnreadable, profile.problem]).toEqual([false, null])
})

test('a name that was typed and not saved is forgotten once its form is gone', async () => {
  const { space, api, sendProfile } = createFakeSpace()
  const { profile } = space
  profile.watch()
  const known = { name: 'Айгерим', delivery: { state: 'confirmed' }, revision: 4 } as const
  sendProfile(known)
  profile.type('Айка')
  let fail = () => {}
  api.profile.setName.mockImplementationOnce(
    () => new Promise((_, reject) => (fail = () => reject(new Error('disk')))),
  )
  const saving = profile.save(true)
  profile.end()
  // Another form reads it anew, and hears nothing of the one before.
  expect([profile.isRead, profile.name, profile.problem]).toEqual([false, '', null])
  sendProfile(known)
  profile.type('Гера')
  fail()
  expect(await saving).toBe(false)
  expect([profile.name, profile.problem]).toEqual(['Гера', null])
})

test('a name in a conflict is sent again only when the user asks', async () => {
  const { space, api, sendProfile } = createFakeSpace()
  space.profile.watch()
  sendProfile({ name: 'Айка', delivery: { state: 'conflict' }, revision: 5 })
  expect(space.profile.isUnaccepted).toBe(true)
  await space.profile.save(false)
  expect(api.profile.setName).not.toHaveBeenCalled()
  await space.profile.save(true)
  expect(api.profile.setName).toHaveBeenCalledWith('Айка', undefined)
})

test('a place that is known from the start is there at once', () => {
  const { api } = createFakeSpace()
  const place = new PlaceStore(api.place, firstView)
  expect([place.view, place.isKnown]).toEqual([firstView, true])
  place.openModule('calendar')
  expect(place.view!.module).toBe('calendar')
  expect(api.place.readViewState).not.toHaveBeenCalled()
})

test('a list of the done goes on by parts, each one from its beginning', async () => {
  const { space, requests, send } = createFakeSpace({ view: { ...firstView, list: 'completed' } })
  await space.place.restore()
  space.watch()
  const most = () => requests.at(-1)!.list!.most
  const page = most()!
  const rows = (count: number) => Array.from({ length: count }, (_, index) => row('o' + index))
  const listed = (count: number, hasMore: boolean) => {
    const list = rows(count)
    const tasks = [task('t', 'Зарядка')]
    const occurrences = list.map(({ id }) => occurrence(id, 't'))
    send(snapshot({ list, hasMore, tasks, occurrences }))
  }
  listed(page, true)
  space.showMore()
  // While the next part is read, reaching the end again asks for the same.
  space.showMore()
  expect([most(), requests.length]).toEqual([page * 2, 2])
  expect(space.tasks.rows!.length).toBe(page)
  listed(page + 5, false)
  space.showMore()
  expect(most()).toBe(page * 2)
  listed(page + 5, true)
  space.place.narrow({ ...noFilter, labels: ['urgent'] })
  expect(most()).toBe(page)
  // The rows are still of the previous filter, and their end says nothing of this one.
  space.showMore()
  expect(most()).toBe(page)
})

test('a list of the done is as long as it was once the user comes back from another module', async () => {
  const { space, requests, send } = createFakeSpace({ view: { ...firstView, list: 'completed' } })
  await space.place.restore()
  space.watch()
  const occurrences = [occurrence('o', 't')]
  send(snapshot({ list: [row('o')], hasMore: true, tasks: [task('t', 'Зарядка')], occurrences }))
  space.showMore()
  const { most } = requests.at(-1)!.list!
  space.place.openModule('calendar')
  space.place.openModule('tasks')
  expect(requests.at(-1)!.list!.most).toBe(most)
})
