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
