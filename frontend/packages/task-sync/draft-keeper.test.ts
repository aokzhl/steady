import { expect, test, vi } from 'vitest'

import type { TaskDraft, TaskOccurrence } from '@steady/task-sync'
import { createDraftKeeper } from './model/draft-keeper.ts'
import { newDraft } from './model/task-draft.ts'

const blank = newDraft('today', '2026-12-22')
const titled = (title: string): TaskDraft => ({ ...blank, title })

/** The draft of a space behind the keeper; writes can wait or fail as on a slow or locked file. */
function fakeFile(stored: TaskDraft | null = null) {
  const file = {
    stored,
    started: 0,
    writes: [] as (string | null)[],
    created: [] as string[],
    broken: false,
    failCreate: false,
    ready: Promise.resolve() as Promise<void>,
    hold() {
      let release = () => {}
      file.ready = new Promise((resolve) => {
        release = resolve
      })
      return release
    },
  }
  async function write(draft: TaskDraft | null) {
    file.started += 1
    await file.ready
    if (file.broken) throw new Error('database is locked')
    file.stored = draft
    file.writes.push(draft?.title ?? null)
  }
  const keeper = createDraftKeeper({
    read: async () => {
      if (file.broken) throw new Error('database is locked')
      return file.stored
    },
    save: write,
    remove: () => write(null),
    create: async () => {
      if (file.broken) throw new Error('database is locked')
      if (file.failCreate) throw new Error('disk is full')
      file.created.push(file.stored!.title)
      file.stored = null
      return { id: 'occurrence' } as TaskOccurrence
    },
  })
  return { file, keeper }
}

test('every change is saved, and the ones made during a write only as the last of them', async () => {
  const { file, keeper } = fakeFile()
  expect(await keeper.read()).toBeNull()
  const release = file.hold()
  keeper.change(titled('П'))
  // The first write is under way when the next changes come.
  await vi.waitUntil(() => file.started === 1)
  for (const title of ['По', 'Поз']) keeper.change(titled(title))
  expect(keeper.state().unsaved).toBe(true)
  release()
  expect(await keeper.save()).toBe(true)
  expect(file.writes).toEqual(['П', 'Поз'])
  expect(keeper.state()).toEqual({ unsaved: false, failed: false })
})

test('a draft that became empty is removed, whatever its day', async () => {
  const { file, keeper } = fakeFile(titled('Старый'))
  expect((await keeper.read())?.title).toBe('Старый')
  keeper.change({ ...blank, day: '2026-12-23' })
  expect(await keeper.save()).toBe(true)
  expect(file.stored).toBeNull()
  expect(await keeper.read()).toBeNull()
  // Nothing is written for an empty form.
  keeper.change(blank)
  await keeper.save()
  expect(file.writes).toEqual([null])
})

test('an empty draft an earlier version left in the file is none and is removed', async () => {
  const { file, keeper } = fakeFile(blank)
  expect(await keeper.read()).toBeNull()
  expect(await keeper.save()).toBe(true)
  expect(file.stored).toBeNull()
})

test('a failed write keeps the input for a retry and for the next opening of the form', async () => {
  const { file, keeper } = fakeFile()
  await keeper.read()
  const seen: boolean[] = []
  keeper.subscribe(() => seen.push(keeper.state().failed))
  file.broken = true
  keeper.change(titled('Позвонить'))
  expect(await keeper.save()).toBe(false)
  expect(keeper.state()).toEqual({ unsaved: true, failed: true })
  expect((await keeper.read())?.title).toBe('Позвонить')
  // The failure stays shown while a retry has not succeeded.
  keeper.change(titled('Позвонить врачу'))
  expect(keeper.state().failed).toBe(true)
  await keeper.save()
  file.broken = false
  expect(await keeper.save()).toBe(true)
  expect(file.stored?.title).toBe('Позвонить врачу')
  expect(keeper.state()).toEqual({ unsaved: false, failed: false })
  expect(seen).toContain(true)
  expect(seen.at(-1)).toBe(false)
})

test('a task is created from the last input, which must be saved first', async () => {
  const { file, keeper } = fakeFile()
  await keeper.read()
  keeper.change(titled('Позвонить'))
  file.broken = true
  await expect(keeper.create()).rejects.toThrow()
  expect(file.created).toEqual([])
  expect((await keeper.read())?.title).toBe('Позвонить')
  file.broken = false
  keeper.change(titled('Позвонить врачу'))
  await keeper.create()
  expect(file.created).toEqual(['Позвонить врачу'])
  expect(await keeper.read()).toBeNull()
  expect(keeper.state().unsaved).toBe(false)
})

test('an unreadable draft is read again and never overwritten', async () => {
  const { file, keeper } = fakeFile(titled('Старый'))
  file.broken = true
  await expect(keeper.read()).rejects.toThrow()
  file.broken = false
  expect((await keeper.read())?.title).toBe('Старый')
  expect(file.writes).toEqual([])
})

test('input goes on being saved after a save with nothing to write', async () => {
  const { file, keeper } = fakeFile()
  await keeper.read()
  keeper.change(titled('Позвонить'))
  expect(await keeper.save()).toBe(true)
  expect(await keeper.save()).toBe(true)
  file.failCreate = true
  await expect(keeper.create()).rejects.toThrow('disk is full')
  file.failCreate = false
  keeper.change(titled('Позвонить врачу'))
  expect(await keeper.save()).toBe(true)
  expect(file.stored?.title).toBe('Позвонить врачу')
  await keeper.create()
  expect(file.created).toEqual(['Позвонить врачу'])
})

test('input that is back to what the file holds is no longer a failure', async () => {
  const { file, keeper } = fakeFile(titled('Старый'))
  await keeper.read()
  file.broken = true
  keeper.change(titled('Новый'))
  expect(await keeper.save()).toBe(false)
  keeper.change(titled('Старый'))
  expect(await keeper.save()).toBe(true)
  expect(keeper.state()).toEqual({ unsaved: false, failed: false })
})
