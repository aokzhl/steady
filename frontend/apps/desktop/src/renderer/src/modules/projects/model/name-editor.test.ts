import { expect, test, vi } from 'vitest'

vi.mock('@/shared/api', () => ({ setUnsavedInput: vi.fn() }))

import { createNameEditor } from './name-editor'

const studio = { id: 'studio', name: 'Студия', revision: 3 }

function setUp() {
  const file = { broken: false, written: [] as unknown[][], held: 0 }
  const write = async (...values: unknown[]) => {
    if (file.broken) throw new Error('database is locked')
    file.written.push(values)
  }
  const editor = createNameEditor({
    create: write,
    rename: write,
    hold: () => {
      file.held += 1
      return () => {
        file.held -= 1
      }
    },
  })
  return { file, editor }
}

test('a new name is saved once, and an empty one tells what is missing', async () => {
  const { file, editor } = setUp()
  await editor.start(null, 'sidebar')
  expect(await editor.save(true)).toBe(false)
  expect(editor.state()?.problem).toBe('Введите название проекта.')
  editor.change('Ремонт')
  expect(editor.state()?.problem).toBeNull()
  // Enter and leaving the field at once are one creation.
  expect(await Promise.all([editor.save(true), editor.save(false)])).toEqual([true, true])
  expect(file.written).toEqual([['Ремонт']])
  expect(editor.state()).toBeNull()
})

test('leaving a field without a new name closes it and writes nothing', async () => {
  const { file, editor } = setUp()
  await editor.start(null, 'sidebar')
  expect(await editor.save(false)).toBe(true)
  expect(editor.state()).toBeNull()
  await editor.start(studio, 'heading')
  editor.change('  Студия ')
  expect(await editor.save(true)).toBe(true)
  await editor.start(studio, 'heading')
  editor.change(' ')
  expect(await editor.save(false)).toBe(true)
  expect(file.written).toEqual([])
  expect(file.held).toBe(0)
})

test('a name that could not be written stays, and the window asks about it', async () => {
  const { file, editor } = setUp()
  await editor.start(studio, 'heading')
  editor.change('Студия дизайна')
  expect(file.held).toBe(1)
  file.broken = true
  expect(await editor.save(false)).toBe(false)
  expect(editor.state()).toMatchObject({
    project: 'studio',
    name: 'Студия дизайна',
    problem: 'Не удалось сохранить название. Повторите попытку.',
    saving: false,
  })
  // Another field does not take its place.
  await editor.start(null, 'sidebar')
  expect(editor.state()?.project).toBe('studio')
  expect(file.held).toBe(1)
  file.broken = false
  await editor.start(null, 'sidebar')
  expect(file.written).toEqual([['studio', 'Студия дизайна', 3]])
  expect(editor.state()).toMatchObject({ project: null, name: '' })
  expect(file.held).toBe(0)
})

test('a name can be given up, also with its space', async () => {
  const { file, editor } = setUp()
  await editor.start(studio, 'sidebar')
  editor.change('Другое')
  editor.cancel()
  expect(editor.state()).toBeNull()
  await editor.start(studio, 'sidebar')
  editor.change('Другое')
  editor.end()
  expect(file.held).toBe(0)
  expect(file.written).toEqual([])
})
