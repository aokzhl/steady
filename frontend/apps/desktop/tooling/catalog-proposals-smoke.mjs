// The Proposals of the Assistant for projects, labels and the repeat of a task, in the packaged app (#339): a new
// project corrected in its card and taken back, the archive in place of a deletion, a label with a taken name and one
// that is deleted and comes back to its tasks, several changes at once, and another rule of a series, its end and its
// beginning. The service is a stub that replays the streams recorded by the tests of the real one.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as playwrightExpect } from '@playwright/test'
import { createAssistantFixture } from '../../../tooling/assistant-fixture.mjs'
import { fitsWidth } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'
import { startSessionFixture } from './session-fixture.mjs'
import { localToday, storedItems, storedSpace } from './stored-space.mjs'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const scratch = await mkdtemp(join(tmpdir(), 'steady-catalog-proposals-smoke-'))
const service = createAssistantFixture()
let fixture
let app
let page

const today = localToday()
const weekDayOf = (day) => new Date(day + 'T00:00:00Z').getUTCDay() || 7
const dayAfter = (count) =>
  new Date(Date.parse(today + 'T00:00:00Z') + count * 86_400_000).toISOString().slice(0, 10)
/** The next `count` days from today on that are of these days of the week, 1 is Monday. */
const nextOn = (count, ...days) =>
  Array.from({ length: 7 * count }, (_, index) => dayAfter(index))
    .filter((day) => days.includes(weekDayOf(day)))
    .slice(0, count)
/** The first Monday after today, as the stub gives it. */
const monday = dayAfter(((1 - weekDayOf(today) + 6) % 7) + 1)

const panel = () => page.getByRole('complementary', { name: 'Ассистент' })
const field = () => panel().getByRole('textbox', { name: 'Сообщение Ассистенту' })
const card = (name) => panel().getByRole('region', { name, exact: true }).last()
const inCard = (of, name) => card(of).getByRole('button', { name, exact: true })
const nameIn = (of) => card(of).getByRole('textbox', { name: 'Название' })
const replies = () => panel().locator('.assistant-text')
const sidebar = () => page.getByRole('complementary', { name: 'Списки и проекты' })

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

async function ask(text, recording) {
  service.answersWith(recording)
  await field().fill(text)
  await field().press('Enter')
}
/** Decides about the last card; the reply goes on once the service has the decision. */
async function decide(press) {
  service.answersWith('decided')
  await press()
  await expect(replies().last()).toHaveText('Хорошо,')
  service.writeOn()
  await expect(replies().last()).toHaveText('Хорошо, учёл.')
  return service.asked.at(-1).tool_results[0].output
}

/** Calls the window's own bridge, as a change made elsewhere would come. */
const bridge = (name, ...args) =>
  page.evaluate(
    async ([name, args]) => {
      const { scope } = await window.steady.getAccountContext()
      return window.steady[name](scope, ...args)
    },
    [name, args],
  )
/** The projects and the labels in the file of the account. */
const storedProjects = async () =>
  (await storedSpace(page)).projects.map(({ name, color, archived }) => [name, color, archived])
const storedLabels = async () => (await storedSpace(page)).labels.map(({ name }) => name)
const itemOf = async (title) =>
  (await storedItems(page, 'all', today)).find((item) => item.title === title)
/** The days the walk is planned for, out of the ones that may be asked. */
async function daysOfWalk(...days) {
  const planned = []
  for (const day of days) {
    const items = await page.evaluate(
      async ({ today, day }) => {
        const { scope } = await window.steady.getAccountContext()
        const request = { today, list: null, period: { from: day, through: day }, occurrence: null }
        return new Promise((resolve) => {
          const stop = window.steady.watchSpace(scope, request, (snapshot) => {
            stop()
            const { occurrences, tasks, calendar } = snapshot
            const shown = calendar.planned.map(({ id }) => occurrences.find((o) => o.id === id))
            resolve(shown.map(({ taskId }) => tasks.find((task) => task.id === taskId).title))
          })
        })
      },
      { today, day },
    )
    if (items.includes('Прогулка')) planned.push(day)
  }
  return planned
}

async function createSpace() {
  const studio = await bridge('createProject', 'Студия')
  await bridge('setProjectColor', studio.id, 'studio')
  await bridge('createProject', 'Обучение')
  const label = await bridge('createLabel', 'важное')
  const reading = await bridge('createLabel', 'чтение')
  const create = (title, day, more = {}) => bridge('createTask', { title, day, ...more })
  await create('Макет', today, { project: studio.id, labels: [label.id, reading.id] })
  await create('Глава', null, { project: studio.id, labels: [reading.id] })
  const walk = await create('Прогулка', today)
  await bridge('setTaskSchedule', walk.id, {
    ...{ day: today, plannedTime: null, repeat: { kind: 'daily' } },
  })
  const shopping = await create('Список покупок', today)
  return { studio, reading, walk, shopping }
}

/** The name and the colour are corrected in the card; taken back, the project waits in the archive. */
async function verifyNewProject() {
  await ask('Создай жёлтый проект «Ремонт»', 'project-create')
  await expect(nameIn('Новый проект')).toHaveValue('Ремонт')
  expect(await storedProjects()).toHaveLength(2)
  await nameIn('Новый проект').fill('')
  await expect(inCard('Новый проект', 'Создать')).toBeDisabled()
  await nameIn('Новый проект').fill('Дача')
  await inCard('Новый проект', 'Цвет: Жёлтый').click()
  await page.getByRole('menuitem', { name: 'Бирюзовый' }).click()
  const told = await decide(() => inCard('Новый проект', 'Создать').dblclick())
  expect(told).toMatchObject({
    status: 'applied',
    catalog: [{ action: 'create_project', name: 'Дача', color: 'teal' }],
  })
  await expect(card('Новый проект')).toContainText('Создано')
  await expect(sidebar().getByRole('button', { name: /^Дача/ })).toBeVisible()
  await inCard('Новый проект', 'Отменить').click()
  await expect(card('Новый проект')).toContainText('Проект убран в архив')
  await expect(sidebar().getByRole('button', { name: /^Дача/ })).toHaveCount(0)
  await inCard('Новый проект', 'Создать').click()
  await expect(card('Новый проект')).toContainText('Создано')
  expect(await storedProjects()).toEqual([
    ['Студия', 'studio', false],
    ['Обучение', null, false],
    ['Дача', 'teal', false],
  ])
}

async function verifyProject() {
  await ask('Переименуй «Студию» в «Мастерскую»', 'project-rename')
  await expect(card('Название проекта')).toContainText('2 задачи')
  await decide(() => inCard('Название проекта', 'Переименовать').click())
  await expect(sidebar().getByRole('button', { name: /^Мастерская/ })).toBeVisible()
  await inCard('Название проекта', 'Отменить').click()
  await expect(nameIn('Название проекта')).toHaveValue('Мастерская')

  await ask('Сделай «Студию» фиолетовой', 'project-color')
  await expect(card('Цвет проекта')).toContainText('Синий')
  await decide(() => inCard('Цвет проекта', 'Изменить').click())
  expect((await storedProjects())[0]).toEqual(['Студия', 'violet', false])
  await inCard('Цвет проекта', 'Отменить').click()
  await expect(inCard('Цвет проекта', 'Изменить')).toBeEnabled()

  // There is no deletion of a project: the archive is offered in its place.
  await ask('Удали проект «Студия»', 'project-archive')
  await expect(card('Проект в архив')).toContainText(
    '2 задачи скроются из общих списков и календаря',
  )
  await expect(card('Проект в архив')).toContainText('Можно вернуть из архива')
  await decide(() => inCard('Проект в архив', 'В архив').click())
  await expect(card('Проект в архив')).toContainText('Убрано в архив')
  expect((await storedProjects())[0]).toEqual(['Студия', 'studio', true])
  expect(await itemOf('Макет')).toBeUndefined()
  await ask('Верни «Студию» из архива', 'project-restore')
  await decide(() => inCard('Проект из архива', 'Восстановить').click())
  expect(await itemOf('Макет')).toBeDefined()
}

async function verifyLabels({ reading }) {
  await ask('Создай метку «Важное»', 'label-taken')
  await expect(card('Новая метка')).toContainText(
    'Метка «важное» уже есть. Выберите другое название.',
  )
  await expect(inCard('Новая метка', 'Создать')).toBeDisabled()
  await nameIn('Новая метка').fill('срочно')
  await expect(card('Новая метка')).not.toContainText('уже есть')
  await decide(() => inCard('Новая метка', 'Создать').click())
  expect(await storedLabels()).toEqual(['важное', 'чтение', 'срочно'])

  // Another name comes from elsewhere while the card waits.
  await ask('Переименуй метку «важное» в «срочное»', 'label-rename')
  await expect(card('Название метки')).toContainText('1 задача')
  const { labels } = await storedSpace(page)
  await bridge('renameLabel', labels[0].id, 'главное')
  await inCard('Название метки', 'Переименовать').click()
  await expect(card('Название метки')).toContainText('Проекты и метки уже изменились')
  expect(await storedLabels()).toEqual(['главное', 'чтение', 'срочно'])
  await inCard('Название метки', 'Обновить').click()
  await expect(card('Название метки').locator('s')).toHaveText('главное')
  await decide(() => inCard('Название метки', 'Переименовать').click())
  expect(await storedLabels()).toEqual(['срочное', 'чтение', 'срочно'])

  const labelled = async () => {
    const items = await storedItems(page, 'all', today)
    return items.filter((item) => item.labels.some(({ id }) => id === reading.id)).length
  }
  await ask('Удали метку «чтение»', 'label-delete')
  await expect(card('Удаление метки')).toContainText('Снимется с 2 задач, сами задачи останутся')
  await decide(() => inCard('Удаление метки', 'Удалить').click())
  expect(await storedLabels()).toEqual(['срочное', 'срочно'])
  expect(await labelled()).toBe(0)
  await inCard('Удаление метки', 'Отменить').click()
  await expect(inCard('Удаление метки', 'Удалить')).toBeEnabled()
  expect(await labelled()).toBe(2)
}

/** One is left out, and one has a name that is taken until it is another one. */
async function verifyMany() {
  await ask('Создай проект «Ремонт» и метку «срочно», «Обучение» убери в архив', 'catalog-many')
  const of = 'Проекты и метки'
  await expect(card(of).getByRole('checkbox')).toHaveCount(3)
  await expect(inCard(of, 'Применить 3')).toBeDisabled()
  await nameIn(of).nth(1).fill('горит')
  await expect(inCard(of, 'Применить 3')).toBeEnabled()
  await card(of).getByRole('checkbox', { name: 'Включить «Ремонт»' }).click()
  await page.setViewportSize({ width: 520, height: 700 })
  expect(await fitsWidth(card(of))).toBe(true)
  await page.setViewportSize({ width: 1280, height: 820 })
  await decide(() => inCard(of, 'Применить 2').click())
  await expect(card(of)).toContainText('Применено: 2')
  expect(await storedLabels()).toContain('горит')
  const projects = await storedProjects()
  expect(projects.map(([name, , archived]) => [name, archived])).toEqual([
    ['Студия', false],
    ['Обучение', true],
    ['Дача', false],
  ])
}

async function verifyRepeats({ walk, shopping }) {
  const [week, days] = [Array.from({ length: 14 }, (_, index) => dayAfter(index)), nextOn(4, 2, 4)]
  // Tomorrow is done ahead: it stays whatever the rule gives.
  const { calendar } = await page.evaluate(
    async ({ today, day }) => {
      const { scope } = await window.steady.getAccountContext()
      const request = { today, list: null, period: { from: day, through: day }, occurrence: null }
      return new Promise((resolve) => {
        const stop = window.steady.watchSpace(scope, request, (snapshot) => {
          stop()
          resolve(snapshot)
        })
      })
    },
    { today, day: dayAfter(1) },
  )
  await bridge('setTaskCompleted', calendar.planned[0].id, true)
  const done = (list) => [...new Set([...list, dayAfter(1)])].sort()

  service.meansTask(walk.taskId)
  await ask('Прогулки теперь только по вторникам и четвергам', 'repeat')
  await expect(card('Повтор')).toContainText('Каждый день')
  await expect(card('Повтор')).toContainText('По вторникам и четвергам')
  await expect(card('Повтор')).toContainText(/С какого дняСегодня, \d/)
  await expect(card('Повтор')).toContainText(
    'Прошлые дни, отметки, пропуски и переносы не изменятся',
  )
  expect(await daysOfWalk(...week)).toEqual(week)
  const told = await decide(() => inCard('Повтор', 'Изменить').click())
  expect(told).toMatchObject({
    status: 'applied',
    repeated: { title: 'Прогулка', repeat: { kind: 'days', days: [2, 4] }, from_day: today },
  })
  expect(await daysOfWalk(...week)).toEqual(done(days))
  await inCard('Повтор', 'Отменить').click()
  await expect(inCard('Повтор', 'Изменить')).toBeEnabled()
  expect(await daysOfWalk(...week)).toEqual(week)

  await ask('С понедельника больше не гуляю', 'repeat-end')
  await expect(card('Конец повтора')).toContainText('Не повторяется')
  await expect(card('Конец повтора')).toContainText(/С какого дняПонедельник, \d/)
  await decide(() => inCard('Конец повтора', 'Закончить').click())
  expect(await daysOfWalk(...week)).toEqual(done(week.filter((day) => day < monday)))
  await inCard('Конец повтора', 'Отменить').click()
  await expect(inCard('Конец повтора', 'Закончить')).toBeEnabled()
  expect(await daysOfWalk(...week)).toEqual(week)

  service.meansTask(shopping.taskId)
  await ask('Список покупок составляю каждое воскресенье', 'repeat-new')
  await expect(card('Повтор')).toContainText('Не повторяется')
  await expect(card('Повтор')).not.toContainText('Прошлые дни')
  await decide(() => inCard('Повтор', 'Изменить').click())
  expect(await itemOf('Список покупок')).toMatchObject({ scheduledOn: nextOn(1, 7)[0] })
  await inCard('Повтор', 'Отменить').click()
  await expect(inCard('Повтор', 'Изменить')).toBeEnabled()
  expect(await itemOf('Список покупок')).toMatchObject({ scheduledOn: today, series: null })
}

try {
  fixture = await startSessionFixture(scratch, { assistant: service })
  const { STEADY_TEST_EMAIL: email, STEADY_TEST_PASSWORD: password, ...known } = fixture.env
  const { STEADY_TEST_ACCOUNT_ID: _id, ...services } = known
  await open({ ...process.env, ...services })
  await signIn({ email, password })
  const space = await createSpace()
  await page.getByRole('button', { name: 'Ассистент', exact: true }).first().click()
  await verifyNewProject()
  await verifyProject()
  await verifyLabels(space)
  await verifyMany()
  await verifyRepeats(space)
  console.log(
    'Packaged fixture verified the Proposals for projects, labels and repeats: each change, a taken name, a card out of date and «Отменить».',
  )
} finally {
  await app?.close()
  fixture?.close()
  await rm(scratch, { recursive: true, force: true })
}
