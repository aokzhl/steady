// The Proposals of the time tools and of the settings in the packaged app (#340): a start, a pause with «Отменить»,
// a resume, a stop, a busy session, a card whose session is over, a restart between them, and the settings with the
// theme. The service is a stub that replays the streams recorded by the tests of the real one.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as playwrightExpect } from '@playwright/test'
import { createAssistantFixture } from './assistant-fixture.mjs'
import { fitsWidth } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'
import { startSessionFixture } from './session-fixture.mjs'
import { localToday } from './stored-space.mjs'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const scratch = await mkdtemp(join(tmpdir(), 'steady-time-proposals-smoke-'))
const service = createAssistantFixture()
let fixture
let app
let page

const panel = () => page.getByRole('complementary', { name: 'Ассистент' })
const field = () => panel().getByRole('textbox', { name: 'Сообщение Ассистенту' })
const card = (name) => panel().getByRole('region', { name, exact: true }).last()
const button = (name) => page.getByRole('button', { name, exact: true })
const inCard = (of, name) => card(of).getByRole('button', { name, exact: true })
const inShelf = (name) =>
  page
    .getByRole('region', { name: 'Активная сессия фокуса' })
    .getByRole('button', { name, exact: true })
const theme = () => page.evaluate(() => document.documentElement.dataset.colorTheme)

const look = async (n) => { if (process.env.SHOTS) for (const c of ['light','dark']) { await page.emulateMedia({ colorScheme: c, reducedMotion: 'reduce' }); await page.waitForTimeout(150); await page.screenshot({ path: `${process.env.SHOTS}/${c}-${n}.png` }) } if (process.env.SHOTS) await page.emulateMedia({ colorScheme: null, reducedMotion: 'reduce' }) } // SHOT
async function open(env) {
  app = await openPackagedApp(scratch, env)
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1280, height: 820 })
}
async function signIn({ email, password }) {
  await button('Войти').click()
  const form = page.getByRole('dialog', { name: 'Вход в Steady' })
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden()
}
const openAssistant = () => button('Ассистент').first().click()

/** What a watch of the open space tells first. */
const read = (watch) =>
  page.evaluate(async (watch) => {
    const { scope } = await window.steady.getAccountContext()
    return new Promise((resolve) => {
      const stop = window.steady[watch](scope, (value) => {
        stop()
        resolve(value)
      })
    })
  }, watch)
const session = async () => (await read('watchSession')).session

/** Asks for what `recording` proposes. */
async function ask(recording, phrase) {
  service.answersWith(recording)
  await field().fill(phrase)
  await field().press('Enter')
}
/** The reply goes on once the service has the decision about the last card. */
async function decide(of, name) {
  service.answersWith('decided')
  await inCard(of, name).dblclick()
  await expect.poll(() => service.asked.at(-1).tool_results?.length).toBe(1)
  service.writeOn()
  await expect(panel().locator('.assistant-text').last()).toHaveText('Хорошо, учёл.')
  return service.asked.at(-1).tool_results[0].output
}

async function verifyStart() {
  await ask('timer-start', 'Запусти помодоро на лендинг')
  await expect(card('Помодоро')).toContainText('Подготовить лендинг')
  await expect(card('Помодоро')).toContainText('4 × 25 мин · отдых 5 / 15 мин')
  await expect(card('Помодоро')).toContainText('Студия')
  expect(await session()).toBeNull()

  await look('timer-start') // SHOT  // Two presses.
  const told = await decide('Помодоро', 'Начать')
  expect(told).toMatchObject({
    ...{ status: 'applied', timer: { action: 'start', title: 'Подготовить лендинг' } },
  })
  await expect(card('Помодоро')).toContainText('Запущено')
  await expect(inCard('Помодоро', 'Отменить')).toHaveCount(0)

  await look('timer-started') // SHOT  expect(await session()).toMatchObject({ tool: 'pomodoro', title: 'Подготовить лендинг' })
}

/** A second session does not begin: the card leads to the task of the one that goes on. */
async function verifyBusy() {
  const { id } = await session()
  await ask('timer-free', 'Запусти секундомер')
  await expect(card('Секундомер')).toContainText('Без задачи')
  await expect(card('Секундомер')).toContainText(
    'Уже идёт помодоро «Подготовить лендинг». Остановите эту сессию, чтобы начать новую.',
  )

  await look('timer-busy') // SHOT  await expect(inCard('Секундомер', 'Начать')).toHaveCount(0)
  await page.setViewportSize({ width: 520, height: 700 })
  expect(await fitsWidth(card('Секундомер'))).toBe(true)
  await page.setViewportSize({ width: 1280, height: 820 })
  await inCard('Секундомер', 'К текущей задаче').click()
  await expect(page.getByRole('textbox', { name: 'Название задачи' })).toHaveValue(
    'Подготовить лендинг',
  )
  await page
    .getByRole('group', { name: 'Что в панели' })
    .getByRole('button', { name: 'Ассистент' })
    .click()
  await expect(inCard('Секундомер', 'К текущей задаче')).toBeVisible()
  expect((await session()).id).toBe(id)
}

async function verifyPauseAndResume(env) {
  await ask('timer-pause', 'Поставь на паузу')
  // The message has taken the place of a decision about the busy card.
  await expect(card('Секундомер')).toContainText('Закрыто новым сообщением. Ничего не изменилось')

  await look('timer-pause') // SHOT  await decide('Помодоро', 'Поставить на паузу')
  await expect(card('Помодоро')).toContainText('На паузе')
  expect(await session()).toMatchObject({ running: false })
  await inCard('Помодоро', 'Отменить').click()
  await expect(inCard('Помодоро', 'Поставить на паузу')).toBeEnabled()
  expect(await session()).toMatchObject({ running: true })
  await decide('Помодоро', 'Поставить на паузу')

  // Kept over a restart, with its «Отменить».
  await app.close()
  app = undefined
  await open(env)
  await openAssistant()
  await expect(inCard('Помодоро', 'Отменить')).toBeVisible()
  await ask('timer-resume', 'Продолжай')
  await expect(inCard('Помодоро', 'Продолжить')).toBeVisible()

  await look('timer-resume') // SHOT  // Its button below does the same: the card has nothing left to do.
  await inShelf('Продолжить').click()
  await expect(card('Помодоро')).toContainText('Сессия уже идёт')
  await inShelf('Пауза').click()
  await decide('Помодоро', 'Продолжить')
  await expect(card('Помодоро')).toContainText('Продолжено')
  await expect(inCard('Помодоро', 'Отменить')).toBeVisible()
  expect(await session()).toMatchObject({ running: true })
}

async function verifyStop() {
  await ask('timer-pause', 'Поставь на паузу')
  await expect(inCard('Помодоро', 'Поставить на паузу')).toBeVisible()
  // The session is over by its own button: the card is of no other one.
  await inShelf('Стоп').click()
  await expect(card('Помодоро')).toContainText('Эта сессия уже закончилась')
  await expect(card('Помодоро').getByRole('button')).toHaveCount(0)

  await look('timer-gone') // SHOT
  await ask('timer-free', 'Запусти секундомер')
  await expect(inCard('Секундомер', 'Начать')).toBeVisible()
  await look('timer-free') // SHOT
  await decide('Секундомер', 'Начать')
  await ask('timer-stop', 'Останови')
  await expect(card('Секундомер')).toContainText('Время сохранится в отчёте')

  await look('timer-stop') // SHOT  // The time of at least a second is kept.
  await expect.poll(async () => (await session()).activeMs).toBeGreaterThan(1000)
  await decide('Секундомер', 'Остановить')
  await expect(card('Секундомер')).toContainText('Остановлено')
  await expect(inCard('Секундомер', 'Отменить')).toHaveCount(0)

  await look('timer-stopped') // SHOT  expect(await session()).toBeNull()
}

async function verifySettings(env) {
  const phrase = 'Меня зовут Анна, тема тёмная, помодоро по 50 минут с отдыхом 10'
  const rows = [
    ...['Имя профиля', 'Не указано', 'Анна', 'Тема', 'Светлая', 'Тёмная'],
    ...['Рабочий интервал', '25 мин', '50 мин', 'Короткий отдых', '5 мин', '10 мин'],
  ]
  await page.evaluate(() => window.steady.chooseTheme('light'))
  await expect.poll(theme).toBe('light')
  await ask('settings', phrase)
  const shown = () => card('Настройки').locator('dt, dd > :is(s, span)')
  await expect(shown()).toHaveText(rows)

  await look('change-settings') // SHOT  // Changed elsewhere since the card came.
  await page.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    await window.steady.setProfileName(scope, 'Аня')
  })
  await inCard('Настройки', 'Изменить').click()
  await expect(card('Настройки')).toContainText('Настройки уже изменились')

  await look('settings-stale') // SHOT  expect(await theme()).toBe('light')
  await inCard('Настройки', 'Обновить').click()
  await expect(shown()).toHaveText(rows.with(1, 'Аня'))
  const told = await decide('Настройки', 'Изменить')
  expect(told.settings).toEqual({ profile_name: 'Анна', theme: 'dark', work: 50, short_break: 10 })
  await expect(card('Настройки')).toContainText('Изменено')
  await expect.poll(theme).toBe('dark')

  await app.close()
  app = undefined
  await open(env)
  await openAssistant()
  await expect.poll(theme).toBe('dark')
  await expect(shown()).toHaveText(rows.with(1, 'Аня'))
  expect((await read('watchPomodoroSettings')).plan).toMatchObject({ work: 50, shortBreak: 10 })
  await inCard('Настройки', 'Отменить').click()
  await expect(inCard('Настройки', 'Изменить')).toBeEnabled()
  await expect.poll(theme).toBe('light')
  expect((await read('watchProfile')).name).toBe('Аня')
  expect((await read('watchPomodoroSettings')).plan).toMatchObject({ work: 25, shortBreak: 5 })
}

try {
  fixture = await startSessionFixture(scratch, { assistant: service })
  const { STEADY_TEST_EMAIL: email, STEADY_TEST_PASSWORD: password, ...known } = fixture.env
  const { STEADY_TEST_ACCOUNT_ID: _id, ...services } = known
  const env = { ...process.env, ...services }
  await open(env)
  await signIn({ email, password })
  const { taskId } = await page.evaluate(async (day) => {
    const { scope } = await window.steady.getAccountContext()
    const { id: project } = await window.steady.createProject(scope, 'Студия')
    return window.steady.createTask(scope, { title: 'Подготовить лендинг', day, project })
  }, localToday())
  service.meansTask(taskId)
  await openAssistant()
  await verifyStart()
  await verifyBusy()
  await verifyPauseAndResume(env)
  await verifyStop()
  await verifySettings(env)
  console.log(
    'Packaged fixture verified the Proposals of the time tools and the settings: start, pause, resume, stop, a busy session and one that is over, the theme, undo and restarts.',
  )
} finally {
  await app?.close()
  fixture?.close()
  await rm(scratch, { recursive: true, force: true })
}
