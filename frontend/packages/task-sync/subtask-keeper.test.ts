import { expect, test } from 'vitest'

import { createSubtaskKeeper } from '@steady/task-sync/subtask-keeper'
import { projectArchivedProblem, taskDeletedProblem } from '@steady/task-sync/task-refusal'

const nothing = { text: '', problem: null, adding: false }
const notAdded = 'Не удалось добавить подзадачу. Повторите попытку.'

/** A keeper over a file that answers when the test says. */
function opened() {
  const added: string[] = []
  const answers: ((failure?: Error) => void)[] = []
  let held = 0
  const keeper = createSubtaskKeeper({
    add: (task, title) =>
      new Promise<void>((resolve, reject) =>
        answers.push((failure) => {
          if (failure) return reject(failure)
          added.push(`${task}: ${title}`)
          resolve()
        }),
      ),
    hold: () => {
      held += 1
      return () => void (held -= 1)
    },
  })
  return { keeper, added, answer: (failure?: Error) => answers.shift()!(failure), held: () => held }
}

test('Enter adds the title and leaves the field empty for the next one', async () => {
  const { keeper, added, answer, held } = opened()
  expect(keeper.state('a')).toEqual(nothing)
  expect(await keeper.add('a')).toBe(true)
  keeper.change('a', ' Шаг\n1 ')
  expect(held()).toBe(1)
  const adding = keeper.add('a')
  expect(keeper.state('a')).toMatchObject({ adding: true })
  answer()
  expect(await adding).toBe(true)
  expect(added).toEqual(['a: Шаг 1'])
  expect(keeper.state('a')).toEqual(nothing)
  expect(held()).toBe(0)
})

test('what is typed while a title is being added is the next one', async () => {
  const { keeper, added, answer } = opened()
  keeper.change('a', 'Шаг 1')
  const first = keeper.add('a')
  // The field still has the first one, and the user types on; Enter again adds that too.
  keeper.change('a', 'Шаг 1Шаг 2')
  const second = keeper.add('a')
  answer()
  await expect.poll(() => added.length).toBe(1)
  expect(keeper.state('a').text).toBe('Шаг 2')
  answer()
  expect(await Promise.all([first, second])).toEqual([true, true])
  expect(added).toEqual(['a: Шаг 1', 'a: Шаг 2'])

  // Without Enter it stays in the field, and a second Enter on the same title adds it once.
  keeper.change('a', 'Шаг 3')
  const third = keeper.add('a')
  void keeper.add('a')
  keeper.change('a', 'Шаг 3и ещё')
  answer()
  await third
  expect(added).toHaveLength(3)
  expect(keeper.state('a')).toEqual({ ...nothing, text: 'и ещё' })
})

test('a title that is not valid or could not be written stays with the reason', async () => {
  const { keeper, added, answer, held } = opened()
  keeper.change('a', 'я'.repeat(501))
  expect(await keeper.add('a')).toBe(false)
  expect(keeper.state('a').problem).toContain('500')
  keeper.change('a', 'Шаг')
  expect(keeper.state('a').problem).toBeNull()
  const failing = keeper.add('a')
  answer(new Error('disk'))
  expect(await failing).toBe(false)
  expect(keeper.state('a')).toEqual({ text: 'Шаг', problem: notAdded, adding: false })
  expect(held()).toBe(1)
  // Another task has a field of its own.
  expect(keeper.state('b')).toEqual(nothing)
  const again = keeper.add('a')
  answer()
  expect(await again).toBe(true)
  expect(added).toEqual(['a: Шаг'])
})

test('a title met by a deletion or the archive tells what to do instead of trying again', async () => {
  const { keeper, answer } = opened()
  for (const refusal of [taskDeletedProblem, projectArchivedProblem]) {
    keeper.change('a', 'Шаг')
    const adding = keeper.add('a')
    // Electron puts its own words before the message.
    answer(new Error("Error invoking remote method 'tasks:addChild': Error: " + refusal))
    expect(await adding).toBe(false)
    expect(keeper.state('a')).toEqual({ text: 'Шаг', problem: refusal, adding: false })
  }
})

test('what is typed for a task that is gone for good goes with it', async () => {
  const { keeper, answer, held } = opened()
  let told = 0
  const stop = keeper.subscribe(() => (told += 1))
  keeper.change('a', 'Шаг')
  keeper.change('b', 'Другой')
  const adding = keeper.add('a')
  keeper.drop(['a'])
  answer(new Error('gone'))
  await adding
  expect(keeper.state('a')).toEqual(nothing)
  expect(held()).toBe(1)
  stop()
  const before = told
  keeper.end()
  expect(held()).toBe(0)
  expect(told).toBe(before)
})
