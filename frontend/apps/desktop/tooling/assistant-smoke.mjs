// The chat with the Assistant in the packaged app (#333): the panel, a reply as it is written, a lost connection,
// «Стоп», another try, a restart in the middle of a reply, the limit of a day (#336) and the work without a
// network. The service is a stub that replays the streams recorded by the tests of the real one.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { createAssistantFixture } from '../../../tooling/assistant-fixture.mjs'
import { openPackagedApp } from './packaged-app.mjs'
import { startSessionFixture } from './session-fixture.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-assistant-smoke-'))
const service = createAssistantFixture()
let fixture
let app

const question = 'Что я не успел на этой неделе?'
const task = 'Подготовить план на день'

const button = (page) => page.getByRole('button', { name: 'Ассистент', exact: true }).first()
const panel = (page) => page.getByRole('complementary', { name: 'Ассистент' })
const field = (page) => panel(page).getByRole('textbox', { name: 'Сообщение Ассистенту' })
const details = (page) => page.getByRole('complementary', { name: 'Детали задачи' })
const inPanel = (page, name) => panel(page).getByRole('button', { name, exact: true })
const replies = (page) => panel(page).locator('.assistant-text')

async function signIn(page, { email, password }) {
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog', { name: 'Вход в Steady' })
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden({ timeout: 15_000 })
}

/** The whole recorded answer, once and formatted. */
async function expectWholeAnswer(page) {
  const reply = replies(page).first()
  await expect(reply.getByRole('listitem')).toHaveText([
    'Разобрать ответы анкеты',
    'Отправить прототип команде',
    'Начните с первой',
    'Потом вторая',
  ])
  await expect(reply).toContainText('На этой неделе остались две задачи:')
  await expect(reply.locator('b')).toHaveText('две задачи')
  await expect(inPanel(page, 'Остановить')).toHaveCount(0)
}

async function verifyPanel(page) {
  await page.getByLabel('Новая задача').fill(task)
  await page.getByLabel('Новая задача').press('Enter')
  await expect(details(page)).toBeVisible()

  // ⌘J opens and closes it in every module, with the focus in the field and back.
  const rail = page.getByRole('navigation', { name: 'Разделы Steady' })
  for (const module of ['Календарь', 'Фокус', 'Отчёт', 'Задачи']) {
    await rail.getByRole('button', { name: module }).click()
    await page.keyboard.press('Meta+j')
    await expect(field(page)).toBeFocused()
    await expect(button(page)).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Meta+j')
    await expect(panel(page)).toHaveCount(0)
  }
  await button(page).click()
  await expect(panel(page).getByRole('heading', { name: 'Чем помочь?' })).toBeVisible()
  await expect(details(page)).toBeHidden()

  // The draft stays while the panel shows the details, is closed or goes over another module.
  await field(page).fill('Черновик')
  await inPanel(page, 'Детали').click()
  await expect(details(page)).toBeVisible()
  await expect(panel(page)).toBeHidden()
  await details(page).getByRole('button', { name: 'Ассистент', exact: true }).click()
  await expect(field(page)).toHaveValue('Черновик')
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(details(page)).toBeVisible()
  await rail.getByRole('button', { name: 'Отчёт' }).click()
  await page.keyboard.press('Meta+j')
  await expect(field(page)).toHaveValue('Черновик')
  // Closed details leave the Assistant in front, and the keys stay where they were.
  await rail.getByRole('button', { name: 'Задачи' }).click()
  await inPanel(page, 'Детали').click()
  await details(page).getByRole('button', { name: 'Закрыть панель' }).click()
  await expect(field(page)).toBeVisible()
  await expect(field(page)).not.toBeFocused()
  await rail.getByRole('button', { name: 'Отчёт' }).click()
  // Without a task there are no details to go to; the new one takes the front.
  await page.keyboard.press('Meta+n')
  const title = page.getByRole('textbox', { name: 'Название' })
  await expect(title).toBeFocused()
  await title.press('Escape')
  await expect(field(page)).toBeVisible()
  await rail.getByRole('button', { name: 'Задачи' }).click()
  await field(page).fill('')
}

async function verifyReply(page, log) {
  service.answersWith('answer')
  await inPanel(page, question).click()
  await expect(replies(page)).toHaveText('На этой неделе остались')
  await expect(panel(page).getByText(question)).toBeVisible()
  await expect(inPanel(page, 'Остановить')).toBeVisible()

  // The connection goes, and the model writes on: what it wrote comes after, without a loss or a repeat.
  service.setReachable(false)
  await expect(panel(page).getByRole('status')).toHaveText('Восстанавливаю связь…')
  service.writeOn()
  service.setReachable(true)
  await expectWholeAnswer(page)
  await expect(replies(page)).toHaveCount(1)
  expect(service.asked).toHaveLength(1)

  // The picture of the recorded answer is only a link, and a link tells its address before it opens.
  await expect(panel(page).locator('img')).toHaveCount(0)
  await replies(page).getByRole('button', { name: 'справке' }).click()
  const address = page.getByRole('dialog', { name: 'Адрес ссылки' })
  await expect(address).toContainText('https://example.com/help?week=1')
  expect(log.some((line) => line.includes('Steady opens'))).toBe(false)
  await address.getByRole('button', { name: 'Открыть' }).click()
  await expect
    .poll(() => log.filter((line) => line.includes('Steady opens')))
    .toEqual(['Steady opens https://example.com/help?week=1'])
}

async function verifyStopAndRetry(page) {
  service.answersWith('stopped')
  await field(page).fill('Расскажи подробно')
  await field(page).press('Enter')
  await expect(field(page)).toHaveValue('')
  await expect(replies(page).last()).toHaveText('Начну с начала.')
  await inPanel(page, 'Остановить').click()
  await expect(panel(page).getByText('Остановлено')).toBeVisible()
  await expect(replies(page).last()).toHaveText('Начну с начала.')
  expect(service.stopped).toHaveLength(1)
  await expect(inPanel(page, 'Повторить')).toBeEnabled()

  service.answersWith('interrupted', 'interrupted')
  const asked = 'Перенеси всё просроченное на понедельник'
  await field(page).fill(asked)
  await inPanel(page, 'Отправить').click()
  await expect(replies(page).last()).toHaveText('Нашёл просроченные задачи.')
  service.writeOn()
  const error = panel(page).getByRole('alert')
  await expect(error).toContainText('Ответ оборвался. Задачи не изменились.')
  await error.getByRole('button', { name: 'Повторить' }).click()
  await expect(error).toHaveCount(0)
  await expect(panel(page).getByText(asked)).toHaveCount(1)
  const [first, second] = service.asked.slice(-2)
  expect(second.message).toEqual(first.message)
  expect(second.id).not.toBe(first.id)
  service.writeOn()
  await expect(error).toBeVisible()
}

/** The message comes back into the field, and the reason tells when to send it. */
async function verifyLimit(page) {
  service.answersWith('daily-limit')
  const asked = 'Успею сегодня ещё что-нибудь?'
  const before = await panel(page).getByRole('article').count()
  await field(page).fill(asked)
  await field(page).press('Enter')
  await expect(panel(page).getByRole('status')).toHaveText(
    'Дневной лимит исчерпан. Ассистент снова ответит завтра.',
  )
  await expect(field(page)).toHaveValue(asked)
  await expect(inPanel(page, 'Отправить')).toBeDisabled()
  await expect(panel(page).getByRole('article')).toHaveCount(before)
}

/** The window has neither the token nor a way to the service, and nothing loosened its policy. */
async function verifyWindowIsClosed(page, origin, requests, complaints) {
  expect(requests.filter((url) => !url.startsWith('file:'))).toEqual([])
  expect(complaints).toEqual([])
  const reached = await page.evaluate(
    (url) => fetch(url).then(() => 'reached', () => 'refused'), // prettier-ignore
    origin + '/health/ready',
  )
  expect(reached).toBe('refused')
  const policy = await page
    .locator('meta[http-equiv="Content-Security-Policy"]')
    .getAttribute('content')
  expect(policy).toBe(
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "connect-src 'self' ws://localhost:* ws://127.0.0.1:*; object-src 'none'; base-uri 'none'",
  )
}

async function verifyOffline(page) {
  await page.context().setOffline(true)
  await expect(panel(page).getByRole('status')).toHaveText(
    'Нет сети. Ассистент ответит, когда она появится, задачи работают как обычно.',
  )
  await field(page).fill('Когда появится сеть')
  await expect(inPanel(page, 'Отправить')).toBeDisabled()
  await field(page).press('Enter')
  await expect(field(page)).toHaveValue('Когда появится сеть')
  const other = 'Задача без сети'
  await page.getByLabel('Новая задача').fill(other)
  await page.getByLabel('Новая задача').press('Enter')
  await expect(page.getByRole('checkbox', { name: 'Выполнено: ' + other })).toBeVisible()
  // A new task beside the list leaves the Assistant in front.
  await expect(field(page)).toBeVisible()
  await page.context().setOffline(false)
  await expect(panel(page).getByRole('status')).toHaveCount(0)
  await expect(inPanel(page, 'Отправить')).toBeEnabled()
  await field(page).fill('')
}

/** sso closes the session: the message is not sent, and waits in the field until the same account signs in. */
async function verifyClosedSession(page, { email, password }) {
  fixture.closeSessions()
  const words = 'Не потеряйся'
  const sent = service.asked.length
  await field(page).fill(words)
  await field(page).press('Enter')
  await expect(panel(page).getByRole('status')).toContainText('Сессия завершилась.')
  await expect(field(page)).toHaveValue(words)
  await inPanel(page, 'Войти').click()
  const form = page.getByRole('dialog', { name: 'Вход в Steady' })
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(form).toBeHidden({ timeout: 15_000 })
  await expect(button(page)).toBeVisible()
  if (!(await field(page).isVisible())) await page.keyboard.press('Meta+j')
  await expect(field(page)).toHaveValue(words)
  await expect(inPanel(page, 'Отправить')).toBeEnabled()
  expect(service.asked).toHaveLength(sent)
  await field(page).fill('')
}

async function verifyNarrow(page) {
  await page.setViewportSize({ width: 900, height: 800 })
  const list = page.getByRole('region', { name: 'Задачи на сегодня' })
  await expect(list).toBeVisible()
  const [over, under] = [await panel(page).boundingBox(), await list.boundingBox()]
  expect(over.width).toBe(400)
  expect(over.x).toBeLessThan(under.x + under.width)
  // The details of a task come to the front, and the Assistant waits behind them.
  await list.getByRole('button', { name: task, exact: true }).press('Enter')
  await expect(details(page)).toBeVisible()
  await expect(panel(page)).toBeHidden()
  await details(page).getByRole('button', { name: 'Ассистент', exact: true }).click()
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Meta+j')
  await expect(panel(page)).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 820 })
}

try {
  fixture = await startSessionFixture(scratch, { assistant: service })
  const {
    STEADY_TEST_EMAIL: email,
    STEADY_TEST_PASSWORD: password,
    STEADY_TEST_ACCOUNT_ID: _id,
    ...env
  } = { ...process.env, ...fixture.env }
  app = await openPackagedApp(scratch, env)
  let page = app.window
  await page.setViewportSize({ width: 1280, height: 820 })
  const [requests, complaints] = [[], []]
  page.on('request', (request) => requests.push(request.url()))
  page.on('console', (message) => message.type() === 'error' && complaints.push(message.text()))

  // The guest has neither the button nor the keys.
  await expect(page.getByRole('heading', { name: 'Задач пока нет' })).toBeVisible({
    timeout: 30_000,
  })
  await expect(button(page)).toHaveCount(0)
  await page.keyboard.press('Meta+j')
  await expect(panel(page)).toHaveCount(0)

  await signIn(page, { email, password })
  await expect(button(page)).toBeVisible()
  await verifyPanel(page)
  await verifyReply(page, app.log)
  await verifyWindowIsClosed(page, env.STEADY_ASSISTANT_ORIGIN, requests, complaints)
  await verifyStopAndRetry(page)
  await verifyOffline(page)
  await verifyClosedSession(page, { email, password })
  await verifyNarrow(page)

  // Steady is closed in the middle of a reply, and the next start shows all of it.
  await page.keyboard.press('Meta+j')
  service.answersWith('answer')
  await field(page).fill(question)
  await field(page).press('Enter')
  await expect(replies(page).last()).toHaveText('На этой неделе остались')
  await app.close()
  app = undefined
  service.writeOn()
  app = await openPackagedApp(scratch, env)
  page = app.window
  await page.setViewportSize({ width: 1280, height: 820 })
  await button(page).click()
  await expect(replies(page).last().getByRole('listitem')).toHaveCount(4)
  await expect(panel(page).getByText(question)).toHaveCount(2)
  await expect(inPanel(page, 'Остановить')).toHaveCount(0)
  await verifyLimit(page)

  // Signed out, the guest has none again.
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click()
  await expect(page.getByRole('button', { name: 'Войти' })).toBeVisible()
  await expect(button(page)).toHaveCount(0)
  await expect(panel(page)).toHaveCount(0)
  console.log(
    'Packaged fixture verified the Assistant: the panel, a reply over a lost connection, stop, retry, restart, the limit, no network and the guest.',
  )
} finally {
  await app?.close()
  fixture?.close()
  await rm(scratch, { recursive: true, force: true })
}
