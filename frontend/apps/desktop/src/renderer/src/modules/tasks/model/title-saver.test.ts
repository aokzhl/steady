import { expect, test } from 'vitest'

import { createTitleSaver, type TitleRefusal } from './title-saver'

/** A field with a title over a file whose writes can be held or fail. */
function fakeField(typed: string) {
  const field = {
    typed,
    written: [] as string[],
    saved: null as string | null,
    refusals: [] as string[],
    broken: false,
    blocked: null as string | null,
    ready: Promise.resolve() as Promise<void>,
    hold() {
      let release = () => {}
      field.ready = new Promise((resolve) => {
        release = resolve
      })
      return release
    },
  }
  const saveField = createTitleSaver()
  const input = {
    typed: () => field.typed,
    blocked: () => field.blocked,
    write: async (title: string) => {
      await field.ready
      if (!field.broken) field.written.push(title)
      return !field.broken
    },
    saved: (title: string) => {
      field.saved = title
    },
    refused: ({ type }: TitleRefusal) => {
      field.refusals.push(type)
    },
  }
  return { field, save: () => saveField(input) }
}

test('what is typed during a write is saved before the user leaves', async () => {
  const { field, save } = fakeField('Утром')
  const release = field.hold()
  const entered = save()
  field.typed = 'Утром в 9'
  // Choosing another task or quitting asks to save while the first write is under way.
  const left = save()
  release()
  expect(await left).toBe(true)
  expect(await entered).toBe(true)
  expect(field.written).toEqual(['Утром', 'Утром в 9'])
  expect(field.saved).toBe('Утром в 9')
})

test('an edit is written once, whoever asks to save it', async () => {
  const { field, save } = fakeField(' Утром ')
  await Promise.all([save(), save()])
  expect(field.written).toEqual([' Утром '])
  expect(field.saved).toBe('Утром')
  field.typed = 'Вечером'
  expect(await save()).toBe(true)
  expect(field.saved).toBe('Вечером')
})

test('what is typed during a write and cannot be saved keeps the user', async () => {
  const { field, save } = fakeField('Утром')
  const release = field.hold()
  const left = save()
  field.typed = ' '
  release()
  expect(await left).toBe(false)
  expect(field.refusals).toEqual(['validate'])
  expect(field.saved).toBeNull()
  field.typed = 'Вечером'
  field.broken = true
  expect(await save()).toBe(false)
  expect(field.refusals).toEqual(['validate', 'write'])
  field.broken = false
  expect(await save()).toBe(true)
})

test('a title of a task deleted elsewhere is kept without a write until the task is back', async () => {
  const { field, save } = fakeField('Утром')
  field.blocked = 'Задача удалена.'
  expect(await save()).toBe(false)
  expect(field.refusals).toEqual(['blocked'])
  expect(field.written).toEqual([])
  field.blocked = null
  expect(await save()).toBe(true)
  expect(field.written).toEqual(['Утром'])
})

test('a write that a deletion elsewhere overtakes tells the deletion', async () => {
  const { field, save } = fakeField('Утром')
  const release = field.hold()
  const left = save()
  field.blocked = 'Задача удалена.'
  field.broken = true
  release()
  expect(await left).toBe(false)
  expect(field.refusals).toEqual(['blocked'])
})
