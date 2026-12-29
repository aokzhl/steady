import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { expect, test } from 'vitest'
import { outliveOutput } from './closed-output'

/** Runs a process that logs for ever, closes its output as a killed reader does, and gives its exit code. */
async function codeWithoutReader(setUp: string) {
  const logging = `
    const outliveOutput = ${outliveOutput.toString()}
    ${setUp}
    setInterval(() => console.error('line'), 5)
    setTimeout(() => process.exit(3), 500)
  `
  const child = spawn(process.execPath, ['--input-type=module', '--eval', logging], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  await once(child.stderr, 'data')
  child.stdout.destroy()
  child.stderr.destroy()
  const [code] = await once(child, 'exit')
  return code as number
}

const outputs = '[process.stdout, process.stderr]'

test('a process that logs goes on after its output is closed', async () => {
  expect(await codeWithoutReader(`outliveOutput(${outputs}, () => {})`)).toBe(3)
  // The same process without it dies of the first line.
  expect(await codeWithoutReader('void outliveOutput')).toBe(1)
})

test('a checked app can end itself once nobody reads its output', async () => {
  expect(await codeWithoutReader(`outliveOutput(${outputs}, () => process.exit(7))`)).toBe(7)
})
