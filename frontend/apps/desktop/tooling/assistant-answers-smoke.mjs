// The answers of the Assistant from the data of the account in the packaged app (#337): what it sees of the screen, a
// card of tasks that opens them, the notes it quotes (#341), the time of «Отчёт», a question with choices and a screen it opens. The service is
// a stub that replays the streams recorded by the tests of the real one; the app itself carries the functions out.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as playwrightExpect } from '@playwright/test'
import { createAssistantFixture } from '../../../tooling/assistant-fixture.mjs'
import { addResults, fitsWidth } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'
import { startSessionFixture } from './session-fixture.mjs'
import { localToday, storedItems } from './stored-space.mjs'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const scratch = await mkdtemp(join(tmpdir(), 'steady-answers-smoke-'))
const service = createAssistantFixture()
let fixture
let app
let page

const today = localToday()
const dayBefore = (count) =>
  new Date(Date.parse(today + 'T00:00:00Z') - count * 86_400_000).toISOString().slice(0, 10)
const [layout, letter, answers] = ['Подготовить экран', 'Отправить прототип', 'Разобрать ответы']

const panel = () => page.getByRole('complementary', { name: 'Ассистент' })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const field = () => panel().getByRole('textbox', { name: 'Сообщение Ассистенту' })
const button = (name) => panel().getByRole('button', { name, exact: true })
const card = (name) => panel().getByRole('region', { name })
const seen = () => panel().locator('.assistant-seen')
const replies = () => panel().locator('.assistant-text')
const rail = (name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
const list = (name) => page.locator('.side-link').filter({ hasText: name }).first()
const lastAsked = () => service.asked.at(-1)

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
async function ask(text, ...recordings) {
  service.answersWith(...recordings)
  await field().fill(text)
  await field().press('Enter')
}

/** The tasks of the account; the result is the ids of the tasks by their titles. */
const createTasks = () =>
  page.evaluate(
    async ([[layout, today], [letter, yesterday], [answers, before]]) => {
      const { scope } = await window.steady.getAccountContext()
      const project = (await window.steady.createProject(scope, 'Студия')).id
      const create = async (title, day) =>
        (await window.steady.createTask(scope, { title, day, project })).taskId
      return {
        project,
        [layout]: await create(layout, today),
        [answers]: await create(answers, before),
        [letter]: await create(letter, yesterday),
      }
    },
    [
      [layout, today],
      [letter, dayBefore(1)],
      [answers, dayBefore(2)],
    ],
  )

/** «Вижу: …» follows the lists, the tasks and the modules until it is hidden. */
async function verifySeen(ids) {
  await list('Сегодня').click()
  await page.getByRole('main').getByRole('button', { name: layout }).first().click()
  await expect(seen()).toHaveText(`Вижу: задача «${layout}»`)
  await rail('Календарь').click()
  await expect(seen()).toHaveText('Вижу: Календарь')
  await rail('Задачи').click()
  await list('Завтра').click()
  await expect(seen()).toHaveText('Вижу: Завтра')
  await button('Не показывать Ассистенту').click()
  await expect(seen()).toHaveCount(0)
  await ask('Расскажи подробно', 'stopped')
  await expect(replies().last()).toHaveText('Начну с начала.')
  expect(lastAsked().context.seen).toBeNull()
  await button('Остановить').click()
  await expect(panel().getByText('Остановлено')).toBeVisible()
  // What is opened next shows again.
  await list('Сегодня').click()
  await page.getByRole('main').getByRole('button', { name: layout }).first().click()
  await expect(seen()).toHaveText(`Вижу: задача «${layout}»`)
  return { kind: 'task', id: ids[layout], name: layout }
}

async function verifyTasks(seenTask) {
  const before = service.asked.length
  await ask('Что я не успел на этой неделе?', 'search', 'found')
  const found = card('Не закрыто')
  await expect(replies().last()).toHaveText('С начала недели')
  service.writeOn()
  await expect(replies().last()).toHaveText('С начала недели остались незакрытыми:')
  await expect(found.getByRole('button')).toHaveText([/Разобрать ответы/, /Отправить прототип/])
  expect(lastAsked().context.seen).toEqual(seenTask)
  // The model has got what «Просроченные» shows, and is not asked for more words after the card.
  const [{ output }] = lastAsked().tool_results
  const overdue = (await storedItems(page, 'today', today)).filter(
    ({ group }) => group.kind === 'overdue',
  )
  expect(output.tasks.map(({ title }) => title)).toEqual(overdue.map(({ title }) => title))
  expect(output).toMatchObject({ total: 2, all_shown: true })
  await expect(field()).toBeEnabled()
  expect(service.asked).toHaveLength(before + 2)

  // A row opens its task beside the list, and the chat is there behind it.
  await found.getByRole('button', { name: letter }).click()
  await expect(details().getByRole('textbox', { name: 'Название' })).toHaveValue(letter)
  await expect(panel()).toBeHidden()
  await page
    .getByRole('checkbox', { name: 'Выполнено: ' + letter })
    .first()
    .click()
  await details().getByRole('button', { name: 'Ассистент', exact: true }).click()
  await expect(found).toBeVisible()
  await expect(found.getByRole('button', { name: letter })).toContainText('Выполнено сегодня')
}

/** The service searches by itself; the card quotes the note of this Mac, and a row opens its task. */
async function verifyNotes() {
  const title = 'Записать идеи для следующей недели'
  const task = await page.evaluate(async (title) => {
    const { scope } = await window.steady.getAccountContext()
    const { taskId } = await window.steady.createTask(scope, { title, day: null })
    const note = 'Купить стикеры\n**Проверить** полис ОСАГО: заканчивается 12 декабря.'
    await window.steady.setTaskNote(scope, taskId, note)
    return taskId
  }, title)
  service.meansTask(task)
  const before = service.asked.length
  await ask('Где я писал про страховку машины?', 'notes')
  const notes = card('Найденные заметки')
  await expect(replies().last()).toHaveText('Про страховку есть одна заметка.')
  service.writeOn()
  await expect(replies().last()).toHaveText(
    'Про страховку есть одна заметка. Полис ОСАГО заканчивается 12 декабря.',
  )
  const row = notes.getByRole('button')
  await expect(row).toHaveText(
    `Проверить полис ОСАГО: заканчивается 12 декабря.Заметка задачи «${title}»`,
  )
  await expect(notes.locator('mark')).toHaveText('полис ОСАГО')
  // One reply: the service has asked nothing of this Mac.
  await expect(field()).toBeEnabled()
  expect(service.asked).toHaveLength(before + 1)
  await row.click()
  await expect(details().getByRole('textbox', { name: 'Название' })).toHaveValue(title)
  // The card quotes the note as it is now.
  await page.evaluate(async (task) => {
    const { scope } = await window.steady.getAccountContext()
    await window.steady.setTaskNote(scope, task, 'Полис ОСАГО продлён')
  }, task)
  await details().getByRole('button', { name: 'Ассистент', exact: true }).click()
  await expect(row).toContainText('Полис ОСАГО продлён')
}

async function verifyReport() {
  await ask('На что ушло время фокуса за неделю?', 'report', 'reported')
  await expect(replies().last()).toHaveText('Больше всего времени забрал лендинг.')
  const report = card(/^Фокус, /)
  await expect(report).toContainText('2 ч 20 мин')
  await expect(report.getByRole('listitem')).toHaveText([
    ...[layout + '1 ч 15 мин', letter + '50 мин', answers + '15 мин'],
  ])
  // The words that tell what it means go before it, though the model has written them after.
  const [words, below] = [await replies().last().boundingBox(), await report.boundingBox()]
  expect(words.y).toBeLessThan(below.y)
  const [{ output }] = lastAsked().tool_results
  // «Отчёт», which the Assistant opens, has the same numbers.
  await ask('Открой отчёт', 'screen')
  await expect(rail('Отчёт')).toHaveAttribute('aria-current', 'page')
  await expect(seen()).toHaveText('Вижу: Отчёт')
  const total = page.getByRole('main').getByRole('region', { name: 'Активное время' })
  await expect(total).toContainText(output.time)
  for (const { title, time } of output.rows) {
    await expect(page.getByRole('main')).toContainText(title)
    await expect(page.getByRole('main')).toContainText(time)
  }
}

async function verifyChoice() {
  await ask('Запиши созвон с Аней', 'choice')
  await expect(replies().last()).toHaveText('На какой день записать созвон с Аней?')
  const choices = panel().getByRole('group', { name: 'На какой день записать созвон с Аней?' })
  await expect(choices.getByRole('button')).toHaveText([
    ...['Сегодня', 'Завтра', 'В понедельник', 'Без даты'],
  ])
  service.answersWith('chosen')
  await choices.getByRole('button', { name: 'Завтра' }).click()
  await expect(card('Новые задачи')).toContainText('Завтра')
  expect(lastAsked().message.text).toBe('Завтра')
  // It is a message as any other, and the question stays without its choices.
  await expect(choices).toHaveCount(0)
  await expect(panel().getByText('На какой день записать созвон с Аней?')).toBeVisible()
}

/** The chat has its cards after a restart, and opens no screen again. */
async function verifyRestart(env) {
  await rail('Задачи').click()
  await app.close()
  app = undefined
  await open(env)
  await openAssistant()
  await expect(card('Не закрыто').getByRole('button')).toHaveCount(2)
  await expect(card(/^Фокус, /)).toContainText('2 ч 20 мин')
  await expect(panel().getByText('На какой день записать созвон с Аней?')).toBeVisible()
  await expect(card('Новые задачи').getByRole('button', { name: 'Добавить' })).toBeEnabled()
  await expect(rail('Задачи')).toHaveAttribute('aria-current', 'page')
  await page.setViewportSize({ width: 520, height: 700 })
  for (const each of [card('Не закрыто'), card('Найденные заметки'), card(/^Фокус, /)])
    expect(await fitsWidth(each)).toBe(true)
}

try {
  fixture = await startSessionFixture(scratch, { assistant: service })
  const { STEADY_TEST_EMAIL: email, STEADY_TEST_PASSWORD: password, ...known } = fixture.env
  const { STEADY_TEST_ACCOUNT_ID: account, ...services } = known
  const env = { ...process.env, ...services }
  await open(env)
  await signIn({ email, password })
  const ids = await createTasks()
  await app.close()
  const at = (hours) => new Date(new Date().setHours(hours, 0, 0, 0)).getTime()
  addResults(
    join(scratch, 'profile', 'accounts', account, 'tasks.sqlite'),
    [
      { startedAt: at(1), seconds: 4500, task: ids[layout], title: layout },
      { startedAt: at(4), seconds: 3000, task: ids[letter], title: letter },
      { startedAt: at(6), seconds: 900, task: ids[answers], title: answers },
    ],
    { account },
  )
  await open(env)
  await openAssistant()
  await verifyTasks(await verifySeen(ids))
  await verifyNotes()
  await verifyReport()
  await verifyChoice()
  await verifyRestart(env)
  console.log(
    'Packaged fixture verified the answers of the Assistant: what it sees, tasks that open, a quoted note, the time of «Отчёт», a question with choices, a screen and a restart.',
  )
} finally {
  await app?.close()
  fixture?.close()
  await rm(scratch, { recursive: true, force: true })
}
