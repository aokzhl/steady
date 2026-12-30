import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { createNoteKeeper } from './model/note-keeper.ts'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** A file that takes each write when told. */
function setUp(note: string | null = null) {
  const writes: {
    note: string | null
    basedOn: number | undefined
    end: (ok?: boolean) => void
  }[] = []
  const keeper = createNoteKeeper({
    write: (note, basedOn) =>
      new Promise((resolve, reject) => {
        writes.push({ note, basedOn, end: (ok = true) => (ok ? resolve() : reject(new Error())) })
      }),
  })
  keeper.receive(note, 1)
  const settled = () => vi.advanceTimersByTimeAsync(0)
  return { keeper, writes, settled, pause: () => vi.advanceTimersByTimeAsync(1_000) }
}

test('writes once the user pauses, and only the last text', async () => {
  const { keeper, writes, settled, pause } = setUp()
  expect(keeper.state()).toEqual({ note: '', status: 'saved', problem: null })
  keeper.change('В')
  await vi.advanceTimersByTimeAsync(200)
  keeper.change('Взять')
  expect(keeper.state().status).toBe('saving')
  expect(writes).toEqual([])
  await pause()
  expect(writes).toMatchObject([{ note: 'Взять', basedOn: 1 }])
  expect(keeper.state().status).toBe('saving')
  writes[0]!.end()
  await settled()
  expect(keeper.state()).toEqual({ note: 'Взять', status: 'saved', problem: null })
  await pause()
  expect(writes).toHaveLength(1)
})

test('text typed during a write is written after it, before anyone hears it is saved', async () => {
  const { keeper, writes, settled } = setUp()
  keeper.change('Взять')
  let saved: boolean | null = null
  void keeper.save().then((result) => (saved = result))
  await settled()
  keeper.change('Взять справку')
  writes[0]!.end()
  await settled()
  expect(saved).toBeNull()
  expect(writes.map(({ note }) => note)).toEqual(['Взять', 'Взять справку'])
  writes[1]!.end()
  await settled()
  expect(saved).toBe(true)
  expect(keeper.state().status).toBe('saved')
})

test('a failed write keeps the text, and a retry writes it once', async () => {
  const { keeper, writes, settled, pause } = setUp('Было')
  keeper.change('Стало')
  await pause()
  writes[0]!.end(false)
  await settled()
  expect(keeper.state()).toEqual({ note: 'Стало', status: 'failed', problem: null })
  // A note from another device does not take the unsaved text away.
  keeper.receive('С телефона', 2)
  expect(keeper.state().note).toBe('Стало')
  // Typing on tries again by itself, with the failure still told.
  keeper.change('Стало так')
  expect(keeper.state().status).toBe('failed')
  void keeper.save()
  await settled()
  // On the revision the user began on, so Focus finds the conflict.
  expect(writes[1]).toMatchObject({ note: 'Стало так', basedOn: 1 })
  writes[1]!.end()
  await settled()
  expect(keeper.state().status).toBe('saved')
  await keeper.save()
  expect(writes).toHaveLength(2)
})

test('text put back as it was is not a change', async () => {
  const { keeper, writes, pause } = setUp('Было')
  keeper.change('Было!')
  keeper.change('Было')
  expect(keeper.state().status).toBe('saved')
  await pause()
  expect(writes).toEqual([])
})

test('an emptied note is written as none', async () => {
  const { keeper, writes, settled } = setUp('Было')
  keeper.change('\n ')
  void keeper.save()
  await settled()
  expect(writes[0]!.note).toBeNull()
  writes[0]!.end()
  await settled()
  // What the file answers does not move the caret of the editor.
  keeper.receive(null, 1)
  expect(keeper.state().note).toBe('\n ')
})

test('a note from another device is shown, an own earlier one that comes late is not', async () => {
  const { keeper, writes, settled } = setUp('Было')
  keeper.receive('С телефона', 2)
  expect(keeper.state().note).toBe('С телефона')
  for (const note of ['а', 'аб']) {
    keeper.change(note)
    void keeper.save()
    await settled()
    writes.at(-1)!.end()
    await settled()
  }
  keeper.receive('а', 2)
  expect(keeper.state().note).toBe('аб')
  keeper.receive('аб', 2)
  // Focus confirmed it, and then the other device wrote the earlier text.
  keeper.receive('аб', 4)
  keeper.receive('а', 5)
  expect(keeper.state().note).toBe('а')
  keeper.change('а!')
  void keeper.save()
  await settled()
  expect(writes.at(-1)!.basedOn).toBe(5)
})

test('the note from before the write that arrives after it does not come back', async () => {
  const { keeper, writes, settled } = setUp('Было')
  keeper.change('Стало')
  void keeper.save()
  await settled()
  writes[0]!.end()
  await settled()
  // The details were read before the write and answer only now.
  keeper.receive('Было', 1)
  expect(keeper.state()).toEqual({ note: 'Стало', status: 'saved', problem: null })
  // On a newer revision it is what another device wrote.
  keeper.receive('Было', 3)
  expect(keeper.state().note).toBe('Было')
})

test('a note that is too long is not written and tells what to correct', async () => {
  const { keeper, writes } = setUp()
  keeper.change('я'.repeat(50_001))
  expect(await keeper.save()).toBe(false)
  expect(keeper.state()).toMatchObject({
    status: 'failed',
    problem: expect.stringContaining('Сократите заметку'),
  })
  expect(keeper.state().note).toHaveLength(50_001)
  expect(writes).toEqual([])
  keeper.change('я'.repeat(50_000))
  const saving = keeper.save()
  await vi.advanceTimersByTimeAsync(0)
  writes[0]!.end()
  expect(await saving).toBe(true)
  expect(keeper.state()).toMatchObject({ status: 'saved', problem: null })
})

test('given up text is not written later', async () => {
  const { keeper, writes, pause } = setUp('Было')
  keeper.change('Стало')
  keeper.discard()
  expect(keeper.state().status).toBe('saved')
  await pause()
  expect(writes).toEqual([])
})

test('a write that fails after the text was given up tells nothing', async () => {
  const { keeper, writes, settled } = setUp('Было')
  keeper.change('Стало')
  void keeper.save()
  await settled()
  keeper.discard()
  writes[0]!.end(false)
  await settled()
  expect(keeper.state().status).toBe('saved')
  expect(writes).toHaveLength(1)
})

test('a note that came while the user typed is shown once they put theirs back', async () => {
  const { keeper, writes, pause } = setUp('Было')
  keeper.change('Было!')
  keeper.receive('С телефона', 2)
  keeper.change('Было')
  expect(keeper.state()).toEqual({ note: 'С телефона', status: 'saved', problem: null })
  await pause()
  expect(writes).toEqual([])
})

test('a note written over the saved one takes its place, and what is typed since stays and conflicts', async () => {
  const { keeper, writes, settled, pause } = setUp('Было')
  keeper.change('С Mac')
  await pause()
  writes[0]!.end()
  await settled()
  // Focus has the typed note, and the other device writes over it: the text of the Mac was not lost before that.
  keeper.receive('С Mac', 2)
  keeper.receive('С телефона', 3)
  expect(keeper.state()).toEqual({ note: 'С телефона', status: 'saved', problem: null })

  keeper.change('С телефона и с Mac')
  await pause()
  writes[1]!.end()
  await settled()
  keeper.receive('С телефона и с Mac', 4)
  keeper.change('С телефона и с Mac дальше')
  keeper.receive('Снова с телефона', 5)
  expect(keeper.state().note).toBe('С телефона и с Mac дальше')
  await pause()
  // Focus has a later revision, so the typed note is kept with a conflict.
  expect(writes[2]).toMatchObject({ note: 'С телефона и с Mac дальше', basedOn: 4 })
})
