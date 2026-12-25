// «Выполненные» of a guest with a long history in the packaged app: the last marked ones at once, the older
// ones as the list is scrolled, and the oldest by the search (#259). Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as playwrightExpect } from '@playwright/test'
import { addDone, unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

// CI machines are slow, and several checks may share one.
const expect = playwrightExpect.configure({ timeout: 15_000 })
const scratch = await mkdtemp(join(tmpdir(), 'steady-completed-'))
const services = await unavailableServices()
const env = {
  ...process.env,
  STEADY_SSO_ORIGIN: services.origin,
  STEADY_FOCUS_ORIGIN: services.origin,
  STEADY_SYNC_ORIGIN: services.origin,
}
const history = 250
const oldest = 'Первая запись'
let app
let page

async function open() {
  app = await openPackagedApp(scratch, env)
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1280, height: 820 })
  await expect(page.getByRole('heading', { level: 1 })).not.toBeEmpty()
}
const main = () => page.getByRole('main')
const list = (name) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name, exact: true })
const rows = () => main().locator('[data-task-id] .task-title')
const toEnd = () => main().evaluate((element) => element.scrollTo(0, element.scrollHeight))

try {
  await open()
  // Makes the file of the guest.
  await page.getByRole('textbox', { name: 'Новая задача' }).fill('Сегодняшняя')
  await page.keyboard.press('Enter')
  await expect(rows()).toHaveText(['Сегодняшняя'])
  await app.close()
  const day = 24 * 60 * 60 * 1000
  addDone(
    join(scratch, 'profile', 'guest', 'tasks.sqlite'),
    Array.from({ length: history }, (_, index) => ({
      title: index === 0 ? oldest : `Дело ${index + 1}`,
      doneAt: Date.now() - (history - index) * day,
    })),
  )
  await open()

  await list('Выполненные').click()
  await expect(rows().first()).toHaveText(`Дело ${history}`)
  await expect(rows()).toHaveCount(100)
  await toEnd()
  await expect(rows()).toHaveCount(200)
  await toEnd()
  await expect(rows()).toHaveCount(history)
  await expect(rows().last()).toHaveText(oldest)

  // A task done now comes first, and the list is as long as the user has left it.
  await list('Сегодня').click()
  await main()
    .getByRole('checkbox', { name: /Сегодняшняя/ })
    .click()
  await list('Выполненные').click()
  await expect(rows().first()).toHaveText('Сегодняшняя')
  await expect(rows()).toHaveCount(history + 1)

  // After a restart it begins anew.
  await app.close()
  await open()
  await expect(rows()).toHaveCount(100)

  // A search finds what the list has not come to.
  await page.keyboard.press('Meta+k')
  await page.getByRole('combobox', { name: 'Найти задачу' }).fill(oldest)
  await page.getByRole('option', { name: oldest, exact: true }).click()
  await expect(
    page.getByRole('complementary', { name: 'Детали задачи' }).getByRole('textbox').first(),
  ).toHaveValue(oldest)
  console.log(
    'Packaged Steady.app showed the done tasks of a long history by parts and found the oldest.',
  )
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
