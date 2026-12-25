import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { guestTaskSchema, openGuestTasks, type TaskSpace } from '@steady/task-sync'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { SpaceStore, type SpaceApi } from './index.ts'

// The stores over the real space of a guest, as the phone has it: without IPC in between.

const today = '2026-12-23'
let folder: string
let tasks: TaskSpace
let space: SpaceStore
let stop: () => void

const apiOf = (open: TaskSpace): SpaceApi => ({
  watch: (request, listener) => open.watchSpace(request, listener, () => listener(null)),
  projects: {
    create: (name) => open.createProject({ name }),
    rename: (id, name, basedOn) => open.renameProject(id, name, basedOn),
    setColor: (id, color) => open.setProjectColor(id, color),
    archive: (id) => open.archiveProject(id),
    restore: (id) => open.restoreProject(id),
  },
  labels: {
    create: (name) => open.createLabel({ name }),
    rename: (id, name, basedOn) => open.renameLabel(id, name, basedOn),
    remove: (id) => open.deleteLabel(id),
    undoRemove: (deleted) => open.undoDeleteLabel(deleted),
  },
  tasks: open,
  focus: {
    watchSession: (listener) => open.watchSession((session) => listener({ session })),
    watchSettings: (listener) => open.watchPomodoroSettings(listener),
    startSession: async () => {},
    changeSession: async () => {},
    adjustSession: async () => {},
    saveSession: async () => {},
    savePlan: (plan) => open.savePomodoroPlan(plan),
    saveTaskPlan: async () => {},
    resetCycle: async () => {},
  },
  profile: {
    watch: (listener) => open.watchProfile(listener),
    setName: (name, basedOn) => open.setProfileName(name, basedOn),
  },
  place: open,
})

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'steady-stores-'))
  const database = new PowerSyncDatabase({
    schema: guestTaskSchema,
    database: {
      ...{ dbFilename: 'tasks.sqlite', dbLocation: folder },
      implementation: { type: 'node:sqlite' },
    },
  })
  tasks = openGuestTasks({
    ...{ database, newId: randomUUID },
    now: () => new Date(2026, 11, 23, 12),
  })
  space = new SpaceStore(apiOf(tasks), {
    ...{ hold: () => () => {}, projectGone: '', today },
    monotonic: () => performance.now(),
  })
  await space.place.restore()
  stop = space.watch()
})
afterEach(async () => {
  stop()
  await tasks.close()
  await rm(folder, { recursive: true, force: true })
})

const titles = () =>
  space.tasks.rows?.map(({ id }) => {
    const { task, completed } = space.tasks.occurrence(id)!
    return [task.title, task.project?.name ?? null, completed]
  })

test('what a model changes comes back from the file, in every place that shows it', async () => {
  const home = await tasks.createProject({ name: 'Дом' })
  const created = await tasks.createTask({ title: 'Полить цветы', day: today })
  await expect.poll(titles).toEqual([['Полить цветы', null, false]])
  const occurrence = space.tasks.occurrence(created.id)!

  await expect.poll(() => space.projects.find(home.id)?.name).toBe('Дом')
  expect(await occurrence.task.setProject(home.id)).toBe(true)
  expect(await occurrence.task.rename('Полить фикус')).toBe(true)
  await expect.poll(titles).toEqual([['Полить фикус', 'Дом', false]])
  await tasks.renameProject(home.id, 'Быт')
  await expect.poll(titles).toEqual([['Полить фикус', 'Быт', false]])

  space.place.openModule('calendar')
  await expect.poll(() => space.tasks.calendar?.planned.map(({ id }) => id)).toEqual([created.id])
  // The calendar has the very same record.
  expect(space.tasks.occurrence(created.id)).toBe(occurrence)
  expect(await occurrence.setCompleted(true)).toBe(true)
  await expect.poll(() => space.tasks.counts?.all).toBe(0)
  expect(occurrence.listed.completed).toBe(true)
})

test('the place outlives the store', async () => {
  space.place.openList('inbox')
  await expect.poll(async () => (await tasks.readViewState()).list).toBe('inbox')
  const next = new SpaceStore(apiOf(tasks), {
    ...{ hold: () => () => {}, projectGone: '', today },
    monotonic: () => 0,
  })
  await next.place.restore()
  expect(next.place.view?.list).toBe('inbox')
})
