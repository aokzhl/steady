// The Assistant of production in the packaged Steady.app (#343), with the real model, for a few cents:
//   mise run assistant:production         the consent, tasks from a text, a move with «Отменить», a note by its
//                                         meaning, a second Mac, turning it off
//   mise run assistant:production stop    the same, and before the end it waits until somebody stops the service and
//                                         starts it again, and checks that the tasks go on meanwhile
// It signs in to a test account of its own, whose tasks it deletes. How to make and remove the account:
// docs/assistant-production.md. With the addresses of a stand in STEADY_*_ORIGIN it runs there instead.
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { productionOrigins } from '../../../packages/native-session/model/production-origins.ts'
import { openPackagedApp } from './packaged-app.mjs'
import { localToday, storedItems } from './stored-space.mjs'

// The only one it ever signs in to: it deletes all tasks of the account.
const email = 'assistant-check@steady.test'
const passwordFile = process.env.STEADY_CHECK_PASSWORD_FILE ?? join(homedir(), '.steady-check')
const isStopped = process.argv[2] === 'stop'
const names = ['STEADY_SSO_ORIGIN', 'STEADY_FOCUS_ORIGIN', 'STEADY_SYNC_ORIGIN']
const isStand = names.some((name) => process.env[name])
const assistant = isStand ? process.env.STEADY_ASSISTANT_ORIGIN : productionOrigins.assistant
if (!assistant) throw new Error('The apps do not know the address of the Assistant yet')
const password = (await readFile(passwordFile, 'utf8')).trim()

const today = localToday()
const dayAfter = (count) =>
  new Date(Date.parse(today + 'T00:00:00Z') + count * 86_400_000).toISOString().slice(0, 10)
/** The model takes seconds, and so does a change on its way to the other Mac. */
const slow = { timeout: 60_000 }
/** The app of each Mac by the folder with its files, in the order they were opened. */
const apps = new Map()
const say = (text) => console.log(new Date().toLocaleTimeString('ru') + '  ' + text)

/** Opens the app on the Mac whose files are in `scratch`. */
async function start(scratch) {
  const app = await openPackagedApp(scratch, isStand ? process.env : {}, { production: !isStand })
  apps.set(scratch, app)
  const page = app.window
  page.setDefaultTimeout(20_000)
  await page.setViewportSize({ width: 1280, height: 820 })
  return page
}
/** A Mac with nothing on it, signed in to the account. */
async function openMac() {
  const scratch = await mkdtemp(join(tmpdir(), 'steady-assistant-production-'))
  const page = await start(scratch)
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog', { name: 'Вход в Steady' })
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden(slow)
  await expect(page.getByRole('region', { name: 'Задачи на сегодня' })).toBeVisible(slow)
  return page
}

const panel = (page) => page.getByRole('complementary', { name: 'Ассистент' })
const inPanel = (page, name) => panel(page).getByRole('button', { name, exact: true })
const field = (page) => panel(page).getByRole('textbox', { name: 'Сообщение Ассистенту' })
const card = (page, name) => panel(page).getByRole('region', { name, exact: true }).last()
const openAssistant = (page) =>
  page.locator('.titlebar').getByRole('button', { name: 'Ассистент' }).click()
/** Calls the window's own bridge, as a change by hand would. */
const bridge = (page, name, ...args) =>
  page.evaluate(
    async ([name, args]) => {
      const { scope } = await window.steady.getAccountContext()
      return window.steady[name](scope, ...args)
    },
    [name, args],
  )
/** The tasks that are not deleted, each with its day, its time and its title. */
const tasks = (page) => storedItems(page, 'all', today)
const dayOf = async (page, title) =>
  (await tasks(page)).find((task) => task.title === title)?.scheduledOn

/** Whether `locator` shows within five seconds. */
const comes = (locator) =>
  locator.waitFor({ timeout: 5000 }).then(
    () => true,
    () => false,
  )
/**
 * Asks in a chat of its own until the card `name` comes. The model may answer otherwise or break off, so it is
 * asked up to `times`; an answer of its own is printed.
 */
async function askFor(page, text, name, { times = 2, pause = 0 } = {}) {
  for (let left = times; ; left--) {
    await inPanel(page, 'Новый чат').click()
    await field(page).fill(text)
    await field(page).press('Enter')
    const answered = panel(page).locator('.assistant-text').last()
    await expect(card(page, name).or(answered).first()).toBeVisible(slow)
    await expect(inPanel(page, 'Остановить')).toHaveCount(0, slow)
    // The card opens a moment after the words before it.
    if (await comes(card(page, name))) return card(page, name)
    say(`Без карточки «${name}»: ${(await answered.textContent()).slice(0, 200)}`)
    if (left <= 1) throw new Error(`No card «${name}» for «${text}»`)
    await page.waitForTimeout(pause)
  }
}
/** Waits for the words after a decision: the next message would close the reply. */
const settled = (page) => expect(inPanel(page, 'Остановить')).toHaveCount(0, slow)

async function consent(page) {
  await openAssistant(page)
  const allow = inPanel(page, 'Разрешить')
  await expect(field(page).or(allow)).toBeVisible(slow)
  if (await allow.isVisible()) {
    await expect(panel(page)).toContainText('OpenRouter')
    await expect(panel(page)).toContainText('Ничего без вашего нажатия')
    await expect(field(page)).toHaveCount(0)
    await allow.click()
    say('Согласие: показано и дано')
  } else say('Согласие уже дано, прошлая проверка его не отозвала')
  await expect(field(page)).toBeEnabled(slow)
}

/** Two tasks from a phrase, on this Mac and on the other one. Returns the title of the visit. */
async function createTasks(page, other) {
  const asked = await askFor(
    page,
    'Завтра в 10:00 врач, послезавтра купить корм коту',
    'Новые задачи',
  )
  expect(await tasks(page)).toHaveLength(0)
  await asked.getByRole('button', { name: /^Добавить/ }).click()
  await expect(asked).toContainText('Добавлено: 2')
  await settled(page)
  const made = await tasks(page)
  expect(made.map((task) => task.scheduledOn).sort()).toEqual([dayAfter(1), dayAfter(2)])
  await expect.poll(async () => (await tasks(other)).length, slow).toBe(2)
  const { title } = made.find((task) => task.scheduledOn === dayAfter(1))
  say(`Задачи из текста: ${made.map((task) => `«${task.title}»`).join(', ')}, пришли на второй Mac`)
  return title
}

async function moveAndUndo(page, other, title) {
  const move = await askFor(page, `Перенеси задачу «${title}» на послезавтра`, 'Перенос')
  expect(await dayOf(page, title)).toBe(dayAfter(1))
  await move.getByRole('button', { name: /^Перенести/ }).click()
  await expect(move).toContainText('Перенесено: 1')
  await settled(page)
  await expect.poll(() => dayOf(other, title), slow).toBe(dayAfter(2))
  await move.getByRole('button', { name: 'Отменить', exact: true }).click()
  await expect(move.getByRole('button', { name: /^Перенести/ })).toBeEnabled()
  await expect.poll(() => dayOf(other, title), slow).toBe(dayAfter(1))
  say('Перенос применён и отменён, второй Mac видел оба изменения')
}

/** The words of the question are not in the note. It goes over Focus to the index, which takes some seconds. */
async function findNote(page, { title, note, question, quote }) {
  const found = await askFor(page, question, 'Найденные заметки', { times: 5, pause: 10_000 })
  await expect(found).toContainText(quote)
  await expect(found).toContainText(title)
  say(`Поиск по смыслу: «${question}» нашёл «${note}»`)
}
async function writeNote(page, { title, note }) {
  const { taskId } = await bridge(page, 'createTask', { title, day: null })
  await bridge(page, 'setTaskNote', taskId, note)
}

/** Whether the service answers. */
const answers = () =>
  fetch(assistant + '/health/ready', { signal: AbortSignal.timeout(5000) }).then(
    (response) => response.ok,
    () => false,
  )
const until = (isUp) => expect.poll(answers, { timeout: 15 * 60_000, intervals: [3000] }).toBe(isUp)

/**
 * The tasks go on without the service, and what they say meanwhile is found once it is back. The app that starts
 * meanwhile keeps the chat it had open. Returns the page of that start.
 */
async function withoutService(page, other) {
  say('ОСТАНОВИТЕ Ассистента. Жду до 15 минут…')
  await until(false)
  say('Ассистент не отвечает, проверяю задачи')
  await bridge(page, 'createTask', { title: 'Без Ассистента', day: today })
  await expect.poll(() => dayOf(other, 'Без Ассистента'), slow).toBe(today)
  await bridge(other, 'createTask', { title: 'Со второго Mac', day: today })
  await expect.poll(() => dayOf(page, 'Со второго Mac'), slow).toBe(today)
  const note = {
    ...{ title: 'Съездить на дачу', note: 'Взять шланг и семена укропа' },
    ...{ question: 'Где у меня записано про огород?', quote: 'семена укропа' },
  }
  await writeNote(page, note)
  const [[scratch, app]] = apps
  await app.close()
  page = await start(scratch)
  await openAssistant(page)
  await expect(panel(page)).toContainText('Ассистент пока не отвечает', slow)
  say('Задачи идут в обе стороны, Steady после перезапуска говорит, что Ассистент не отвечает')
  say('ЗАПУСТИТЕ Ассистента. Жду до 15 минут…')
  await until(true)
  await expect(panel(page)).toContainText('Где я писал про страховку?', slow)
  await expect(panel(page)).not.toContainText('Ассистент пока не отвечает')
  await findNote(page, note)
  say('Ассистент вернулся: прежний чат на месте, заметка, написанная без него, найдена')
  return page
}

async function turnOff(page) {
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Настройки…' }).click()
  const settings = page.getByRole('dialog', { name: 'Настройки' })
  const section = settings.getByRole('region', { name: 'Ассистент' })
  await expect(section).toContainText('Включён')
  await section.getByRole('button', { name: 'Отключить…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Отключить Ассистента?' })
  await dialog.getByText('Удалить историю чатов').click()
  await dialog.getByRole('button', { name: 'Отключить и удалить' }).click()
  await expect(dialog).toBeHidden(slow)
  await expect(section).toContainText('Отключён')
  await expect(section).toContainText('Ваши данные никуда не отправляются')
  await settings.getByRole('button', { name: 'Отмена' }).click()
  await expect(inPanel(page, 'Разрешить')).toBeVisible()
  await expect(field(page)).toHaveCount(0)
  say('Отключён, чаты удалены, снова нужно согласие')
}

async function deleteTasks(page, other) {
  for (const { taskId } of await tasks(page)) await bridge(page, 'deleteTask', taskId, false)
  await expect.poll(async () => (await tasks(other)).length, slow).toBe(0)
}

try {
  say(`Steady.app и ${isStand ? 'стенд' : 'production'}, аккаунт ${email}`)
  let page = await openMac()
  const other = await openMac()
  // What a run that failed has left.
  await deleteTasks(page, other)
  await consent(page)
  await moveAndUndo(page, other, await createTasks(page, other))
  const note = {
    ...{ title: 'Документы на машину', note: 'Полис ОСАГО заканчивается 14 марта' },
    ...{ question: 'Где я писал про страховку?', quote: 'ОСАГО' },
  }
  await writeNote(page, note)
  await findNote(page, note)
  if (isStopped) page = await withoutService(page, other)
  await turnOff(page)
  await deleteTasks(page, other)
  say('Готово')
} finally {
  for (const app of apps.values()) await app.close()
  for (const scratch of apps.keys()) await rm(scratch, { recursive: true, force: true })
}
