import { expect, test, vi } from 'vitest'
import { Command } from './index.ts'

/** A command whose answers the test gives itself. */
function openCommand() {
  const answers: { resolve: (result: string) => void; reject: () => void }[] = []
  const send = vi.fn(
    (_input: string) =>
      new Promise<string>((resolve, reject) =>
        answers.push({ resolve, reject: () => reject(new Error('disk')) }),
      ),
  )
  const seen: string[] = []
  const state = () =>
    [command.isRunning && 'running', command.isFailed && 'failed', command.result]
      .filter(Boolean)
      .join(' ')
  const command: Command<string, string> = new Command(send, {
    onDone: (result, input) => void seen.push(`${input} ${result}: ${state()}`),
    onFailed: (input) => void seen.push(`${input} failed: ${state()}`),
  })
  return { command, send, answers, seen, state }
}

test('a command tells that it runs and then its result, or that it failed', async () => {
  const { command, answers, seen, state } = openCommand()
  expect(state()).toBe('')
  const first = command.run('one')
  expect(state()).toBe('running')
  answers[0]!.reject()
  await first
  expect(state()).toBe('failed')
  const second = command.run('two')
  // Nothing of the last time stays while it runs again.
  expect(state()).toBe('running')
  answers[1]!.resolve('done')
  await second
  expect(state()).toBe('done')
  // What follows from it begins while it still runs, so that nothing can be pressed in between.
  expect(seen).toEqual(['one failed: running', 'two done: running'])
})

test('a second press while it runs is the same command', async () => {
  const { command, send, answers } = openCommand()
  const first = command.run('one')
  await command.run('two')
  expect(send).toHaveBeenCalledOnce()
  answers[0]!.resolve('done')
  await first
  expect(command.result).toBe('done')
})

test('a command that was forgotten still does what follows, but tells nothing of itself', async () => {
  const { command, answers, seen, state } = openCommand()
  const first = command.run('one')
  command.reset()
  expect(state()).toBe('')
  const second = command.run('two')
  answers[0]!.reject()
  await first
  expect([state(), seen]).toEqual(['running', ['one failed: running']])
  answers[1]!.resolve('done')
  await second
  expect(state()).toBe('done')
  command.reset()
  expect(state()).toBe('')
})

test('a run gives its own result, and a failure tells what it was asked with and why', async () => {
  const { command, answers } = openCommand()
  const first = command.run('one')
  expect(await command.run('two')).toBeNull()
  answers[0]!.reject()
  expect(await first).toBeNull()
  expect(command.failure).toEqual({ input: 'one', error: new Error('disk') })
  const next = command.run('three')
  expect(command.failure).toBeNull()
  answers[1]!.resolve('done')
  expect(await next).toEqual({ result: 'done' })
})

test('choices that go one over another are each sent, and the last tells how it went', async () => {
  const answers: { resolve: () => void; reject: () => void }[] = []
  const send = vi.fn(
    (_choice: string) =>
      new Promise<void>((resolve, reject) =>
        answers.push({ resolve, reject: () => reject(new Error('disk')) }),
      ),
  )
  const command = new Command(send, { overlaps: true })
  const [first, second] = [command.run('high'), command.run('low')]
  expect(send.mock.calls).toEqual([['high'], ['low']])
  answers[0]!.reject()
  expect(await first).toBeNull()
  // The failure of an earlier choice says nothing of the last one.
  expect([command.isRunning, command.isFailed]).toEqual([true, false])
  answers[1]!.resolve()
  expect(await second).toEqual({ result: undefined })
  expect([command.isRunning, command.isFailed]).toEqual([false, false])
})
