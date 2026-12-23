import { expect, test } from 'vitest'

import { createNameKeeper } from './model/name-keeper.ts'
import { projectNameProblem } from './model/project.ts'

const studio = { id: 'studio', name: 'Студия', revision: 3 }
const home = { id: 'home', name: 'Личное', revision: 1 }

function setUp() {
  const file = { broken: false, written: [] as unknown[][], held: 0 }
  let answer = () => {}
  let writing = Promise.resolve()
  const write = async (...values: unknown[]) => {
    await writing
    if (file.broken) throw new Error('database is locked')
    file.written.push(values)
  }
  const names = createNameKeeper<'sidebar' | 'heading'>({
    create: write,
    rename: write,
    problem: projectNameProblem,
    gone: 'Проект удалён.',
    hold: () => {
      file.held += 1
      return () => {
        file.held -= 1
      }
    },
  })
  return {
    file,
    names,
    /** Holds the writes until the returned function is called. */
    slow() {
      writing = new Promise((resolve) => (answer = resolve))
      return () => answer()
    },
  }
}

test('a new name is saved once, and an empty one tells what is missing', async () => {
  const { file, names } = setUp()
  await names.start(null, 'sidebar')
  expect(await names.save(true)).toBe(false)
  expect(names.state()?.problem).toBe('Введите название проекта.')
  names.change('Ремонт')
  expect(names.state()?.problem).toBeNull()
  // Enter and leaving the field at once are one creation.
  expect(await Promise.all([names.save(true), names.save(false)])).toEqual([true, true])
  expect(file.written).toEqual([['Ремонт']])
  expect(names.state()).toBeNull()
})

test('leaving a field without a new name closes it and writes nothing', async () => {
  const { file, names } = setUp()
  await names.start(null, 'sidebar')
  expect(await names.save(false)).toBe(true)
  expect(names.state()).toBeNull()
  await names.start(studio, 'heading')
  names.change('  Студия ')
  expect(await names.save(true)).toBe(true)
  await names.start(studio, 'heading')
  names.change(' ')
  expect(await names.save(false)).toBe(true)
  expect(names.state()).toBeNull()
  expect(file.written).toEqual([])
  expect(file.held).toBe(0)
})

test('a name that could not be written stays, and the client asks about it', async () => {
  const { file, names } = setUp()
  await names.start(studio, 'heading')
  names.change('Студия дизайна')
  expect(file.held).toBe(1)
  file.broken = true
  expect(await names.save(false)).toBe(false)
  expect(names.state()).toMatchObject({
    id: 'studio',
    name: 'Студия дизайна',
    problem: 'Не удалось сохранить название. Повторите попытку.',
    saving: false,
  })
  // Another field does not take its place.
  await names.start(null, 'sidebar')
  expect(names.state()?.id).toBe('studio')
  expect(file.held).toBe(1)
  file.broken = false
  await names.start(null, 'sidebar')
  expect(file.written).toEqual([['studio', 'Студия дизайна', 3]])
  expect(names.state()).toMatchObject({ id: null, name: '' })
  expect(file.held).toBe(0)
})

test('while a name is being written it takes no changes and cannot be given up', async () => {
  const { file, names, slow } = setUp()
  await names.start(studio, 'sidebar')
  names.change('Студия дизайна')
  const written = slow()
  const saved = names.save(true)
  names.cancel()
  names.change('Другое')
  expect(names.state()).toMatchObject({ name: 'Студия дизайна', saving: true })
  file.broken = true
  written()
  expect(await saved).toBe(false)
  expect(names.state()).toMatchObject({ name: 'Студия дизайна', saving: false })
})

test('a name given up with its space does not come back when its write fails', async () => {
  const { file, names, slow } = setUp()
  await names.start(studio, 'sidebar')
  names.change('Другое')
  const written = slow()
  const saved = names.save(true)
  names.end()
  file.broken = true
  written()
  await saved
  expect(names.state()).toBeNull()
  expect(file.held).toBe(0)
})

test('a name that could not be saved moves to where its field is opened again', async () => {
  const { file, names } = setUp()
  expect(await names.start(studio, 'heading')).toBe(true)
  names.change('Студия дизайна')
  file.broken = true
  await names.save(false)
  expect(await names.start(studio, 'sidebar')).toBe(true)
  expect(names.state()).toMatchObject({ place: 'sidebar', name: 'Студия дизайна' })
  // The field of another name does not open over it.
  expect(await names.start(null, 'heading')).toBe(false)
  expect(names.state()).toMatchObject({ id: 'studio', place: 'sidebar' })
})

test('a name of a thing deleted elsewhere stays to be read and holds no other name back', async () => {
  const { file, names } = setUp()
  names.know([studio, home])
  await names.start(studio, 'sidebar')
  names.change('Студия дизайна')
  names.know([studio, home])
  expect(names.state()).toMatchObject({ id: 'studio' })
  names.know([home])
  expect(names.state()).toBeNull()
  expect(names.lost()).toMatchObject({ name: 'Студия дизайна', problem: 'Проект удалён.' })
  // Nothing can save it any more, so nothing asks to.
  expect(file.held).toBe(0)
  expect(await names.start(home, 'sidebar')).toBe(true)
  expect(names.state()).toMatchObject({ id: 'home' })
  expect(names.lost()).toMatchObject({ name: 'Студия дизайна' })
  names.dismissLost()
  expect(names.lost()).toBeNull()
  expect(file.written).toEqual([])
})

test('a deletion that comes while the name is being written keeps what was typed', async () => {
  const { file, names, slow } = setUp()
  names.know([studio])
  await names.start(studio, 'sidebar')
  names.change('Студия дизайна')
  const written = slow()
  const saved = names.save(true)
  names.know([])
  expect(names.state()).toMatchObject({ saving: true })
  file.broken = true
  written()
  expect(await saved).toBe(true)
  expect(names.state()).toBeNull()
  expect(names.lost()).toMatchObject({ name: 'Студия дизайна' })
})

test('a field without a new name closes with its thing', async () => {
  const { names } = setUp()
  names.know([studio])
  await names.start(studio, 'sidebar')
  names.know([])
  expect(names.state()).toBeNull()
  expect(names.lost()).toBeNull()
})

test('a new name stays in its field until the list has it', async () => {
  const { file, names } = setUp()
  names.know([studio, home])
  await names.start(studio, 'heading')
  names.change('Студия дизайна')
  expect(await names.save(true)).toBe(true)
  // It is written: nothing is left to ask about, to change or to save again.
  expect(names.state()).toMatchObject({ name: 'Студия дизайна', saving: true })
  expect(file.held).toBe(0)
  names.change('Другое')
  names.cancel()
  expect(await names.save(false)).toBe(true)
  expect(file.written).toHaveLength(1)
  // A list read before the write still has the old name.
  names.know([studio, home])
  expect(names.state()).toMatchObject({ name: 'Студия дизайна' })
  names.know([{ ...studio, name: 'Студия дизайна' }, home])
  expect(names.state()).toBeNull()
  expect(names.lost()).toBeNull()
})

test('a list with the new name may come before the answer of the write', async () => {
  const { names, slow } = setUp()
  names.know([studio])
  await names.start(studio, 'heading')
  names.change('Студия дизайна')
  const written = slow()
  const saved = names.save(true)
  names.know([{ ...studio, name: 'Студия дизайна' }])
  expect(names.state()).toMatchObject({ saving: true })
  written()
  await saved
  expect(names.state()).toBeNull()
})

test('a written name that waits for the list gives way to another field and to a deletion', async () => {
  const { file, names } = setUp()
  names.know([studio, home])
  await names.start(studio, 'sidebar')
  names.change('Студия дизайна')
  await names.save(true)
  expect(await names.start(home, 'sidebar')).toBe(true)
  expect(names.state()).toMatchObject({ id: 'home', saving: false })
  names.change('Дом')
  await names.save(true)
  names.know([studio])
  expect(names.state()).toBeNull()
  // It was saved, so nothing is lost.
  expect(names.lost()).toBeNull()
  expect(file.written).toHaveLength(2)
})

test('a name can be given up, also with its space', async () => {
  const { file, names } = setUp()
  await names.start(studio, 'sidebar')
  names.change('Другое')
  names.cancel()
  expect(names.state()).toBeNull()
  await names.start(studio, 'sidebar')
  names.change('Другое')
  names.end()
  expect(file.held).toBe(0)
  expect(file.written).toEqual([])
})
