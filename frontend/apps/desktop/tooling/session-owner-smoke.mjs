// The session of a task that is deleted, of a project that goes to the archive and of a week that is
// skipped (#178, #170), in the packaged app. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-session-owner-'))
const services = await unavailableServices()
const env = {
  ...process.env,
  STEADY_SSO_ORIGIN: services.origin,
  STEADY_FOCUS_ORIGIN: services.origin,
  STEADY_SYNC_ORIGIN: services.origin,
}
let app
let page

const main = () => page.getByRole('main')
const row = (title) => main().getByRole('button', { name: title, exact: true })
const rail = (name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
const sidebar = () => page.getByRole('complementary', { name: 'Списки и проекты' })
const details = (name = 'Детали задачи') => page.getByRole('complementary', { name })
const inDetails = (name, place = details()) => place.getByRole('button', { name, exact: true })
const tools = (title) => main().getByRole('button', { name: 'Инструменты времени: ' + title })
const item = (name) => page.getByRole('menuitem', { name, exact: true })
const shelf = () => page.getByRole('region', { name: 'Активная сессия фокуса' })
const inShelf = (name) => shelf().getByRole('button', { name, exact: true })
const question = () => page.getByRole('dialog', { name: /^Остановить сессию и удалить/ })
const answer = (name) => question().getByRole('button', { name, exact: true })
const notice = () => page.getByRole('group', { name: 'Уведомление' })
const seconds = async () => {
  const [minutes, rest] = (await shelf().getByRole('timer').textContent()).split(':').map(Number)
  return minutes * 60 + rest
}
const worked = () => expect.poll(seconds).toBeGreaterThanOrEqual(1)

try {
  app = await openPackagedApp(scratch, env)
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1280, height: 820 })
  const layout = 'Собрать макет'
  const cleaning = 'Уборка'
  const studio = 'Студия'
  await sidebar().getByRole('button', { name: 'Новый проект' }).click()
  await sidebar().getByRole('textbox', { name: 'Название нового проекта' }).fill(studio)
  await page.keyboard.press('Enter')
  await sidebar().getByRole('button', { name: studio, exact: true }).click()
  const add = main().getByRole('textbox', { name: 'Новая задача' })
  await add.fill(layout)
  await add.press('Enter')
  await row(layout).click()
  await details().getByRole('textbox', { name: 'Новая подзадача' }).fill('Черновик')
  await page.keyboard.press('Enter')
  await inDetails('Открыть подзадачу Черновик').click()

  // The session of the subtask is called by its path, and its project stays out of the archive.
  const child = details('Детали подзадачи')
  await inDetails('Фокус', child).click()
  await item('Секундомер').click()
  await expect(shelf()).toContainText(layout + ' › Черновик')
  await worked()
  await inShelf('Пауза').click()
  await rail('Календарь').click()
  await sidebar()
    .getByRole('button', { name: 'Меню проекта ' + studio })
    .click()
  await expect(item('В архив')).toBeDisabled()
  await expect(item('В архив')).toHaveAccessibleDescription(
    'В проекте идёт сессия. Сначала закончите её.',
  )
  await item('К текущей задаче').click()
  await expect(child.getByRole('textbox', { name: 'Название подзадачи' })).toHaveValue('Черновик')
  await rail('Задачи').click()
  await sidebar().getByRole('button', { name: studio, exact: true }).click()

  // The deletion of its task asks; «Отмена» and Escape change nothing.
  await row(layout).click()
  await inDetails('Удалить задачу').click()
  await expect(question()).toContainText(`Идёт сессия: ${layout} › Черновик.`)
  await answer('Отмена').click()
  await expect(question()).toHaveCount(0)
  await expect(inDetails('Удалить задачу')).toBeFocused()
  await inDetails('Удалить задачу').press('Enter')
  await page.keyboard.press('Escape')
  await expect(question()).toHaveCount(0)
  await expect(inShelf('Продолжить')).toBeVisible()
  await expect(row(layout)).toBeVisible()
  await inDetails('Удалить задачу').click()
  await answer('Остановить и удалить').click()
  await expect(shelf()).toHaveCount(0)
  await expect(row(layout)).toHaveCount(0)
  // The time stays with its title, and the undo brings the task back without a session.
  await notice().getByRole('button', { name: 'Отменить' }).click()
  await expect(row(layout)).toBeVisible()
  await expect(shelf()).toHaveCount(0)
  await rail('Фокус').click()
  await expect(
    main().getByRole('region', { name: 'Последние записи' }).getByRole('listitem'),
  ).toHaveText([/^ЧерновикСекундомер/])
  await rail('Задачи').click()

  // A week is not skipped before «Стоп», from its details and from its row.
  await sidebar().getByRole('button', { name: 'Сегодня', exact: true }).click()
  await page.keyboard.press('Meta+n')
  const form = details('Новая задача')
  await form.getByRole('textbox', { name: 'Название', exact: true }).fill(cleaning)
  await form.getByRole('button', { name: /^Расписание: / }).click()
  const schedule = page.getByRole('dialog', { name: 'Расписание' })
  await schedule.getByRole('button', { name: /^Повтор / }).click()
  await schedule.getByRole('button', { name: /^Правило повторения: / }).click()
  await page.getByRole('menuitemradio', { name: 'Раз в неделю', exact: true }).click()
  await schedule.getByRole('button', { name: 'Готово', exact: true }).click()
  await form.getByRole('button', { name: 'Создать задачу' }).click()
  await expect(inDetails('Пропустить')).toBeEnabled()
  await inDetails('Фокус').click()
  await item('Секундомер').click()
  await worked()
  await expect(inDetails('Пропустить')).toBeDisabled()
  await expect(details()).toContainText('Сначала нажмите «Стоп».')
  await tools(cleaning).click()
  await expect(item('Пропустить неделю')).toBeDisabled()
  await expect(item('Пропустить неделю')).toHaveAccessibleDescription('Сначала нажмите «Стоп».')
  await page.keyboard.press('Escape')
  await inShelf('Стоп').click()
  await expect(shelf()).toHaveCount(0)
  await inDetails('Пропустить').click()
  await expect(details()).toContainText('Пропущено')
  await expect(details().getByRole('region', { name: 'История фокуса' })).toContainText(
    'Секундомер',
  )
  console.log(
    'Packaged Steady.app: the guest was asked before the deletion of a task whose subtask had the session, kept its time and got the task back, found its project out of the archive meanwhile, and skipped a week only after its session',
  )
} catch (error) {
  await page
    ?.screenshot({ path: join(tmpdir(), 'steady-session-owner-failure.png') })
    .catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
