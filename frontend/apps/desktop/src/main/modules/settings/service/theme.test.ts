import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { Theme } from '../../../../ipc'
import { createThemeSetting } from './theme'

let profile: string
beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'steady-theme-'))
})
afterEach(() => rm(profile, { recursive: true, force: true }))

const open = () => {
  const appearance: { themeSource: Theme } = { themeSource: 'system' }
  return { appearance, setting: createThemeSetting(profile, appearance) }
}

test('a theme is as in the system until the user chooses one, and the next start opens in it', async () => {
  const first = open()
  expect(first.setting.read()).toBe('system')
  await first.setting.choose('dark')
  expect(first.appearance.themeSource).toBe('dark')
  // Applied before anything else runs, so no window shows another one.
  const second = open()
  expect(second.appearance.themeSource).toBe('dark')
  expect(second.setting.read()).toBe('dark')
  await second.setting.choose('system')
  expect(open().appearance.themeSource).toBe('system')
})

test('the last of quick choices stays', async () => {
  const { appearance, setting } = open()
  await Promise.all([setting.choose('dark'), setting.choose('light'), setting.choose('dark')])
  expect(appearance.themeSource).toBe('dark')
  expect(await readdir(profile)).toEqual(['settings.json'])
  expect(await readFile(join(profile, 'settings.json'), 'utf8')).toBe('{"theme":"dark"}')
})

test('a broken file is the theme of the system, and a theme that cannot be kept is not shown', async () => {
  const problem = vi.spyOn(console, 'error').mockImplementation(() => {})
  await writeFile(join(profile, 'settings.json'), '{"theme":"sepia"}')
  const { appearance, setting } = open()
  expect(setting.read()).toBe('system')
  expect(problem).toHaveBeenCalled()
  problem.mockRestore()
  await rm(profile, { recursive: true })
  await expect(setting.choose('dark')).rejects.toThrow()
  expect([setting.read(), appearance.themeSource]).toEqual(['system', 'system'])
})
