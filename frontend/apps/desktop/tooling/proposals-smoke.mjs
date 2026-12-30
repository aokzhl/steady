// The Proposals of the Assistant in the packaged app (#334): new tasks with corrections, «Отменить», «Не надо», the
// next message in place of a decision, and a decision the service hears of only after a restart. The service is a
// stub that replays the streams recorded by the tests of the real one.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as playwrightExpect } from '@playwright/test'
import { createAssistantFixture } from '../../../tooling/assistant-fixture.mjs'
import { fitsWidth } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'
import { startSessionFixture } from './session-fixture.mjs'
import { localToday, storedItems } from './stored-space.mjs'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const scratch = await mkdtemp(join(tmpdir(), 'steady-proposals-smoke-'))
const service = createAssistantFixture()
let fixture
let app
let page

const phrase =
  'Завтра врач в 10, к среде собрать документы: паспорт и справка, по понедельникам зал'
const today = localToday()

const panel = () => page.getByRole('complementary', { name: 'Ассистент' })
const field = () => panel().getByRole('textbox', { name: 'Сообщение Ассистенту' })
const cards = () => panel().getByRole('region', { name: 'Новые задачи' })
const card = () => cards().last()
const inCard = (name) => card().getByRole('button', { name, exact: true })
const rows = () => card().locator('.assistant-row')
const titles = () => card().getByRole('textbox', { name: 'Название' })
const item = (name) => page.getByRole('menuitem', { name, exact: true })
const replies = () => panel().locator('.assistant-text')

async function open(env) {
  app = await openPackagedApp(scratch, env)
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1280, height: 820 })
}
async function signIn({ email, password }) {
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog', { name: 'Вход в Steady' })
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden()
}

/** The button waits for the account; ⌘J would do nothing before it is open. */
const openAssistant = () =>
  page.getByRole('button', { name: 'Ассистент', exact: true }).first().click()

/** The open tasks of the account in its file, by their titles. */
async function stored() {
  const items = await storedItems(page, 'all', today)
  return new Map(items.map((task) => [task.title, task]))
}
/** Asks for the recorded tasks; the card waits. */
async function propose() {
  service.answersWith('proposal')
  await field().fill(phrase)
  await field().press('Enter')
  await expect(inCard('Добавить 3')).toBeEnabled()
}
/** The reply goes on once the service has the decision `status` of the last card. */
async function expectTold(status) {
  await expect.poll(() => service.asked.at(-1).tool_results?.[0].output.status).toBe(status)
  await expect(replies().last()).toHaveText('Хорошо,')
  service.writeOn()
  await expect(replies().last()).toHaveText('Хорошо, учёл.')
}

async function verifyCreation(project, label) {
  await propose()
  await expect(replies().last()).toHaveText(
    'Получилось три задачи. Проверьте дни перед добавлением.',
  )
  await expect(titles()).toHaveCount(3)
  await expect(rows().nth(0)).toContainText('Завтра, 10:00')
  await expect(rows().nth(0)).toContainText('важное')
  await expect(rows().nth(1).getByRole('listitem')).toHaveText(['Паспорт', 'Справка'])
  await expect(rows().nth(2)).toContainText('по понедельникам')
  // Until the press there is nothing, and what the model has written alone does not change that.
  expect((await stored()).size).toBe(0)

  // Nothing chosen creates nothing.
  for (const box of await card().getByRole('checkbox').all()) await box.click()
  await expect(inCard('Добавить')).toBeDisabled()
  await card().getByRole('checkbox', { name: 'Включить «Сходить к врачу»' }).click()
  await card().getByRole('checkbox', { name: 'Включить «Зал»' }).click()
  await titles().first().fill('Записаться к терапевту')
  await rows().first().getByRole('button', { name: 'День: Завтра, 10:00' }).click()
  await item('Сегодня').click()
  await expect(rows().first()).toContainText('Сегодня, 10:00')
  await rows().nth(2).getByRole('button', { name: 'Проект: Личное' }).click()
  await item('Входящие').click()
  // Closed and opened, the panel keeps what is corrected.
  await page.keyboard.press('Meta+j')
  await expect(panel()).toHaveCount(0)
  await page.keyboard.press('Meta+j')
  await expect(titles().first()).toHaveValue('Записаться к терапевту')

  service.answersWith('decided')
  await inCard('Добавить 2').dblclick()
  await expect(card()).toContainText('Добавлено: 2')
  await expect(rows()).toHaveCount(2)
  const tasks = await stored()
  expect([...tasks.keys()].sort()).toEqual(['Зал', 'Записаться к терапевту'])
  expect(tasks.get('Записаться к терапевту')).toMatchObject({
    ...{ scheduledOn: today, plannedTime: 600, project, labels: [{ name: label }] },
  })
  expect(tasks.get('Зал')).toMatchObject({ project: null, series: { period: 'day' } })
  // The list beside the panel has them at once.
  await expect(
    page.getByRole('checkbox', { name: 'Выполнено: Записаться к терапевту' }),
  ).toBeVisible()
  await expectTold('applied')
  const [told] = service.asked.at(-1).tool_results
  expect(told.output.tasks.map(({ title, day }) => [title, day])).toEqual([
    ['Записаться к терапевту', today],
    ['Зал', tasks.get('Зал').scheduledOn],
  ])
  expect(service.asked).toHaveLength(2)
}

async function verifyUndo() {
  await inCard('Отменить').click()
  await expect(inCard('Добавить 2')).toBeEnabled()
  expect((await stored()).size).toBe(0)
  // The next message closes the card, and tells of what was undone.
  service.answersWith('answer')
  await field().fill('Что я не успел на этой неделе?')
  await field().press('Enter')
  await expect(card()).toContainText('Закрыто новым сообщением. Ничего не изменилось')
  await expect(card().getByRole('button')).toHaveCount(0)
  await expect(replies().last()).toHaveText('На этой неделе остались')
  expect(service.asked.at(-1)).toMatchObject({
    message: { text: 'Что я не успел на этой неделе?' },
    tool_results: [{ output: { status: 'cancelled', closed_by_message: true } }],
  })
  service.writeOn()
  await expect(replies().last().getByRole('listitem')).toHaveCount(4)
}

async function verifyDecline() {
  await propose()
  service.answersWith('decided')
  await inCard('Не надо').click()
  await expect(card()).toContainText('Ничего не изменилось')
  await expect(card()).not.toContainText('Закрыто')
  await expectTold('cancelled')
  expect((await stored()).size).toBe(0)
  await page.setViewportSize({ width: 520, height: 700 })
  await expect(card()).toBeVisible()
  expect(await fitsWidth(card())).toBe(true)
  await page.setViewportSize({ width: 1280, height: 820 })
}

/** The service is away as the person decides, and Steady is closed before it is back. */
async function verifyRestart(env) {
  await propose()
  const asked = service.asked.length
  service.setReachable(false)
  await inCard('Добавить 3').click()
  await expect(card()).toContainText('Добавлено: 3')
  await app.close()
  app = undefined
  expect(service.asked).toHaveLength(asked)
  service.setReachable(true)
  service.answersWith('decided')
  await open(env)
  await openAssistant()
  await expect(card()).toContainText('Добавлено: 3')
  await expectTold('applied')
  expect([...(await stored()).keys()].sort()).toEqual([
    ...['Зал', 'Собрать документы', 'Сходить к врачу'],
  ])
  // What was decided before is shown too.
  await expect(cards()).toHaveCount(3)
  await expect(cards().first()).toContainText('Закрыто новым сообщением.')
  await inCard('Отменить').click()
  await expect(inCard('Добавить 3')).toBeEnabled()
  expect((await stored()).size).toBe(0)
}

try {
  fixture = await startSessionFixture(scratch, { assistant: service })
  const { STEADY_TEST_EMAIL: email, STEADY_TEST_PASSWORD: password, ...known } = fixture.env
  const { STEADY_TEST_ACCOUNT_ID: _id, ...services } = known
  const env = { ...process.env, ...services }
  await open(env)
  await signIn({ email, password })
  const project = await page.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    await window.steady.createLabel(scope, 'важное')
    return (await window.steady.createProject(scope, 'Личное')).id
  })
  await openAssistant()
  await verifyCreation(project, 'важное')
  await verifyUndo()
  await verifyDecline()
  await verifyRestart(env)
  console.log(
    'Packaged fixture verified the Proposals: tasks with corrections, undo, decline, the next message and a restart.',
  )
} finally {
  await app?.close()
  fixture?.close()
  await rm(scratch, { recursive: true, force: true })
}
