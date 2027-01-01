// Run by `bash tooling/stand.sh sync desktop` with the packaged app: real sso, Focus and PowerSync.
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from '@playwright/test'
import { openPackagedApp } from './packaged-app.mjs'
import {
  completedInFocus,
  completion,
  createTask,
  deliveryNote,
  env,
  focusSql,
  signInToday,
  startDeviceLink,
  today,
} from './sync-stand.mjs'
import { checkAccount } from './account-sync.mjs'
import { checkAssistant } from './assistant-sync.mjs'
import { checkGoogle } from './google-sync.mjs'
import { checkGuestImport } from './guest-import-sync.mjs'
import { checkLabels } from './labels-sync.mjs'
import { checkNotes } from './notes-sync.mjs'
import { checkPomodoroPlan } from './pomodoro-plan-sync.mjs'
import { checkProjects } from './projects-sync.mjs'
import { checkRepeats } from './repeats-sync.mjs'
import { checkSeries } from './series-sync.mjs'
import { checkStopwatch } from './stopwatch-sync.mjs'
import { checkSubtasks } from './subtasks-sync.mjs'
import { checkTaskEditing, taskPatch } from './task-editing-sync.mjs'
import { checkTaskPlanning } from './task-planning-sync.mjs'
import { checkTaskRemoval } from './task-removal-sync.mjs'
const accountA = { id: env('STEADY_TEST_ACCOUNT_ID'), email: env('STEADY_TEST_EMAIL') }
const accountB = { id: env('STEADY_TEST_ACCOUNT_ID_B') }
const unsentWarning = 'Изменения ещё не отправлены. Они сохранены на этом устройстве'

// The features of an account, in the order of the whole run. Names in the arguments run only them.
const scenarios = {
  editing: (device) => checkTaskEditing({ ...device, today }),
  planning: checkTaskPlanning,
  removal: checkTaskRemoval,
  projects: checkProjects,
  labels: checkLabels,
  subtasks: checkSubtasks,
  repeats: checkRepeats,
  series: checkSeries,
  stopwatch: checkStopwatch,
  'pomodoro-plan': checkPomodoroPlan,
  assistant: checkAssistant,
  notes: checkNotes,
  'guest-import': checkGuestImport,
  account: checkAccount,
  google: checkGoogle,
}
const named = process.argv.slice(2)
const unknown = named.filter((name) => !Object.hasOwn(scenarios, name))
if (unknown.length > 0) {
  console.error(
    `No scenario ${unknown.join(', ')}. There are: ${Object.keys(scenarios).join(', ')}`,
  )
  process.exit(2)
}

const newScratch = () => mkdtemp(join(tmpdir(), 'steady-task-sync-'))
let scratch = await newScratch()
const scratches = [scratch]
let app
let link

function addTask(owner, title) {
  const task = randomUUID()
  focusSql(`INSERT INTO tasks (id, owner_id, title) VALUES ('${task}', '${owner}', '${title}');
    INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on)
    VALUES ('${randomUUID()}', '${task}', '${owner}', '${today}');`)
}

// The owner and day Focus stored for a task created on the Mac.
const storedInFocus = (title) =>
  focusSql(`SELECT t.owner_id || ' ' || o.scheduled_on FROM tasks t
    JOIN task_occurrences o ON o.task_id = t.id WHERE t.title = '${title}'`)

/**
 * Signs in to A as a second device would. The returned function sends an operation to Focus at once and returns
 * its outcome.
 */
async function signInElsewhere() {
  // `focusSql` stops this process, and a service closes an idle connection meanwhile: none is used twice.
  const headers = { 'content-type': 'application/json', connection: 'close' }
  const signIn = await fetch(env('STEADY_SSO_ORIGIN') + '/sessions', {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: accountA.email, password: env('STEADY_TEST_PASSWORD') }),
  })
  const { access_token: access } = await signIn.json()
  return async (operation) => {
    const response = await fetch(env('STEADY_FOCUS_ORIGIN') + '/task-changes', {
      method: 'POST',
      headers: { ...headers, authorization: 'Bearer ' + access },
      body: JSON.stringify({ operations: [operation] }),
    })
    const { outcomes } = await response.json()
    return outcomes?.[0]
  }
}

/**
 * Changes something on another device. A function makes the operation after the sign-in: the app may change the
 * revision it names meanwhile. On a slow machine it still may between the two, and then the operation is made
 * anew, from what Focus has now.
 */
async function sendFromAnotherDevice(operation) {
  const send = await signInElsewhere()
  const makesAnew = typeof operation === 'function'
  let outcome
  for (let left = makesAnew ? 5 : 1; left > 0; left--) {
    outcome = await send(makesAnew ? operation() : operation)
    if (outcome?.status !== 'conflict') break
  }
  expect(outcome).toMatchObject({ status: 'applied' })
}

/** Marks or unmarks the titled task on another device. */
async function markFromAnotherDevice(title, completed) {
  const [occurrence, revision] = focusSql(`SELECT o.id || ' ' || o.completed_revision
    FROM tasks t JOIN task_occurrences o ON o.task_id = t.id WHERE t.title = '${title}'`).split(' ')
  await sendFromAnotherDevice({
    id: randomUUID(),
    table: 'task_occurrences',
    op: 'patch',
    row_id: occurrence,
    data: { completed },
    expected: { completed: Number(revision) },
  })
}

/** The planned time Focus holds for the titled task, in minutes; '' without one. */
const plannedInFocus = (title) =>
  focusSql(`SELECT o.planned_time FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
    WHERE t.title = '${title}'`)

/** The title of the titled task in the open Today, which opens its details. */
const taskTitle = (page, title) => page.getByRole('button', { name: title, exact: true })

/** The list of tasks in the open Today, without the details beside it. */
const accountList = (page) => page.getByRole('region', { name: 'Задачи на сегодня' })

/** Opens the details of the titled task and sets its time in «Расписание». */
async function setTimeInDetails(page, title, time) {
  await taskTitle(page, title).click()
  const details = page.getByRole('complementary', { name: 'Детали задачи' })
  await expect(details.getByRole('heading', { name: title })).toBeVisible()
  await details.getByRole('button', { name: /^Расписание: / }).click()
  await page.getByRole('button', { name: /^Время/ }).click()
  await page.getByLabel('Плановое время').fill(time)
  await page.getByRole('button', { name: 'Готово' }).click()
  await expect(details.getByRole('button', { name: /^Расписание: / })).toHaveAccessibleName(
    'Расписание: Сегодня · ' + time,
  )
}

async function openToday(env) {
  app = await openPackagedApp(scratch, env)
  const page = app.window
  page.setDefaultTimeout(30_000)
  return page
}

const offline = 'https://127.0.0.1:9'
const offlineEnv = {
  ...process.env,
  STEADY_SSO_ORIGIN: offline,
  STEADY_FOCUS_ORIGIN: offline,
  STEADY_SYNC_ORIGIN: offline,
}
/** What a scenario gets: the app signed in to A, with a network or without, and another device. */
const device = {
  async openToday(network) {
    await app.close()
    return openToday(network === 'online' ? { ...process.env } : offlineEnv)
  },
  changeTask: (task, data) => sendFromAnotherDevice(() => taskPatch(task, data)),
  send: sendFromAnotherDevice,
  signInElsewhere,
  async signOut(page) {
    await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click()
    await expect(page.getByRole('button', { name: 'Войти' })).toBeVisible()
  },
  signIn: (page) => signInToday(page, accountA.email, env('STEADY_TEST_PASSWORD')),
  accountA: { ...accountA, password: env('STEADY_TEST_PASSWORD') },
  accountB: accountB.id,
}

const failed = []
/** Runs one part. The others run after its failure too, so that one run tells everything there is to fix. */
async function runPart(name, check) {
  try {
    await check()
    console.log(`${name}: passed`)
  } catch (error) {
    console.error(error)
    console.error(`Не прошёл сценарий «${name}».`)
    failed.push(name)
    // It may have left the profile and the account of the window anyhow.
    await app?.close()
    scratch = await newScratch()
    scratches.push(scratch)
    await openSignedIn()
  }
}

async function openSignedIn() {
  const page = await openToday({ ...process.env })
  await signInToday(page, accountA.email, env('STEADY_TEST_PASSWORD'))
}

async function runNamed() {
  await openSignedIn()
  for (const name of named) await runPart(name, () => scenarios[name](device))
}

async function runAll() {
  await runPart('base', runBase)
  // The features of A one after another: each leaves the app signed in to A, with Today open.
  if (failed.length === 0) await openToday({ ...process.env })
  for (const [name, check] of Object.entries(scenarios)) await runPart(name, () => check(device))
  if (!failed.includes('base')) await runPart('sign-out', runSignOut)
}

async function runBase() {
  addTask(accountA.id, 'Задача A с Focus')
  addTask(accountB.id, 'Задача B с Focus')
  let page = await openToday({ ...process.env })
  // The guest's task stays in the guest's file: it never reaches Focus, nor the account.
  await createTask(page, 'Задача гостя')
  await expect(accountList(page).getByText('Задача гостя')).toBeVisible()
  await expect(deliveryNote(page, 'Задача гостя')).toHaveCount(0)
  const list = await signInToday(page, accountA.email, env('STEADY_TEST_PASSWORD'))
  await expect(list.getByText('Задача A с Focus')).toBeVisible()
  await expect(page.getByText('Задача гостя')).toHaveCount(0)

  addTask(accountA.id, 'Вторая задача A')
  await expect(list.getByText('Вторая задача A')).toBeVisible()
  await expect(page.getByText('Задача B с Focus')).toHaveCount(0)

  await createTask(page, 'Создано на Mac')
  await expect(list.getByText('Создано на Mac')).toBeVisible()
  await expect
    .poll(() => storedInFocus('Создано на Mac'), { timeout: 30_000 })
    .toBe(`${accountA.id} ${today}`)
  // The checkpoint with the accepted write replaces the local row; the task stays listed.
  await page.waitForTimeout(3000)
  await expect(list.getByText('Создано на Mac')).toBeVisible()

  // A mark on the Mac reaches Focus; an unmark from another device reaches the open list.
  await completion(page, 'Создано на Mac').check()
  await expect.poll(() => completedInFocus('Создано на Mac'), { timeout: 30_000 }).toBe('t')
  await markFromAnotherDevice('Создано на Mac', false)
  await expect(completion(page, 'Создано на Mac')).not.toBeChecked({ timeout: 30_000 })
  await app.close()

  const file = new DatabaseSync(join(scratch, 'profile/accounts', accountA.id, 'tasks.sqlite'), {
    readOnly: true,
  })
  const owners = file
    .prepare(
      `SELECT json_extract(data, '$.owner_id') AS owner FROM ps_data__tasks
       UNION ALL SELECT json_extract(data, '$.owner_id') FROM ps_data__task_occurrences`,
    )
    .all()
    .map((row) => row.owner)
  file.close()
  expect(storedInFocus('Задача гостя')).toBe('')
  if (owners.length < 4 || owners.some((owner) => owner !== accountA.id))
    throw new Error('The file of A holds foreign rows: ' + JSON.stringify(owners))

  // No service answers now: the confirmed account keeps its tasks from the local copy.
  page = await openToday(offlineEnv)
  const reopened = accountList(page)
  await expect(reopened.getByText('Задача A с Focus')).toBeVisible()
  await expect(reopened.getByText('Вторая задача A')).toBeVisible()
  await expect(reopened.getByText('Создано на Mac')).toBeVisible()
  await createTask(page, 'Создано без сети')
  await expect(reopened.getByText('Создано без сети')).toBeVisible()
  await completion(page, 'Задача A с Focus').check()
  // Changes made without a network wait in the queue and say so.
  await expect(deliveryNote(page, 'Создано без сети')).toHaveText('Ожидает отправки')
  await expect(deliveryNote(page, 'Задача A с Focus')).toHaveText('Ожидает отправки')
  await expect(deliveryNote(page, 'Вторая задача A')).toHaveCount(0)
  // The details of an account task change its planned time at once, also without a network.
  await setTimeInDetails(page, 'Вторая задача A', '09:30')
  await expect(taskTitle(page, 'Вторая задача A')).toHaveAccessibleDescription(
    'Сегодня, 09:30 Ожидает отправки',
  )
  await app.close()

  page = await openToday(offlineEnv)
  await expect(completion(page, 'Задача A с Focus')).toBeChecked()
  await expect(deliveryNote(page, 'Создано без сети')).toHaveText('Ожидает отправки')
  await expect(deliveryNote(page, 'Задача A с Focus')).toHaveText('Ожидает отправки')
  await expect(taskTitle(page, 'Вторая задача A')).toHaveAccessibleDescription(
    'Сегодня, 09:30 Ожидает отправки',
  )
  await app.close()
  expect(storedInFocus('Создано без сети')).toBe('')
  expect(completedInFocus('Задача A с Focus')).toBe('f')
  expect(plannedInFocus('Вторая задача A')).toBe('')

  // Back online, the queued task and mark reach Focus, and the checkpoint with them ends the note.
  page = await openToday({ ...process.env })
  await expect
    .poll(() => storedInFocus('Создано без сети'), { timeout: 30_000 })
    .toBe(`${accountA.id} ${today}`)
  await expect.poll(() => completedInFocus('Задача A с Focus'), { timeout: 30_000 }).toBe('t')
  await expect.poll(() => plannedInFocus('Вторая задача A'), { timeout: 30_000 }).toBe('570')
  await expect(taskTitle(page, 'Вторая задача A')).toHaveAccessibleDescription('Сегодня, 09:30')
  await expect(accountList(page).getByText('Создано без сети')).toBeVisible()
  await expect(deliveryNote(page, 'Создано без сети')).toHaveCount(0)
  await expect(deliveryNote(page, 'Задача A с Focus')).toHaveCount(0)
  await expect(completion(page, 'Задача A с Focus')).toBeChecked()
  await app.close()

  // sso has closed the session of this Mac: Today keeps the tasks of A, and a mark waits for
  // a sign-in to A, also after a restart.
  link = await startDeviceLink()
  await link.closeSession()
  const linkedEnv = { ...process.env, ...link.env }
  page = await openToday(linkedEnv)
  await expect(page.getByRole('button', { name: 'Войти' })).toBeVisible()
  await completion(page, 'Вторая задача A').check()
  await expect(deliveryNote(page, 'Вторая задача A')).toHaveText('Войдите для синхронизации')
  await app.close()

  await link.online()
  page = await openToday(linkedEnv)
  await expect(completion(page, 'Вторая задача A')).toBeChecked()
  await expect(deliveryNote(page, 'Вторая задача A')).toHaveText('Войдите для синхронизации')
  expect(completedInFocus('Вторая задача A')).toBe('f')
  await page.getByRole('button', { name: 'Войти' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText(`Сессия ${accountA.email} завершилась`)
  // Signing out of the closed session warns that the waiting mark stays on this device.
  await dialog.getByRole('button', { name: 'Выйти' }).click()
  await expect(dialog).toContainText(unsentWarning)
  await dialog.getByRole('button', { name: 'Отмена' }).click()
  await expect(dialog).toContainText(`Сессия ${accountA.email} завершилась`)
  await page.keyboard.press('Escape')
  await signInToday(page, accountA.email, env('STEADY_TEST_PASSWORD'))
  await expect.poll(() => completedInFocus('Вторая задача A'), { timeout: 30_000 }).toBe('t')
  await expect(deliveryNote(page, 'Вторая задача A')).toHaveCount(0, { timeout: 30_000 })
  await app.close()

  // sso closes the session again while an unmark of A waits. Signing in to B from the form of
  // the closed session warns that it stays on this device: cancel keeps A, and after confirming
  // Today of B lists only its task while the unmark of A is not sent. Back in A it leaves.
  await link.closeSession()
  page = await openToday(linkedEnv)
  await expect(page.getByRole('button', { name: 'Войти' })).toBeVisible()
  await completion(page, 'Вторая задача A').uncheck()
  await expect(deliveryNote(page, 'Вторая задача A')).toHaveText('Войдите для синхронизации')
  await link.online()
  await page.getByRole('button', { name: 'Войти' }).click()
  const menu = page.getByRole('dialog')
  async function signInToB() {
    await expect(menu).toContainText(`Сессия ${accountA.email} завершилась`)
    await menu.getByLabel('Email').fill(env('STEADY_TEST_EMAIL_B'))
    await menu.getByLabel('Пароль').fill(env('STEADY_TEST_PASSWORD_B'))
    await menu.getByRole('button', { name: 'Войти' }).click()
    await expect(menu).toContainText('Войти в другой аккаунт?')
    await expect(menu).toContainText(unsentWarning)
  }
  await signInToB()
  await menu.getByRole('button', { name: 'Отмена' }).click()
  await expect(deliveryNote(page, 'Вторая задача A')).toHaveText('Войдите для синхронизации')
  await signInToB()
  await menu.getByRole('button', { name: 'Войти' }).click()
  await expect(menu).toBeHidden()
  await expect(accountList(page).getByText('Задача B с Focus')).toBeVisible()
  await expect(page.getByText('Вторая задача A')).toHaveCount(0)
  await page.waitForTimeout(3000)
  expect(completedInFocus('Вторая задача A')).toBe('t')
  // B has nothing unsent, so its sign-out asks nothing.
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await menu.getByRole('button', { name: 'Выйти' }).click()
  await expect(menu).toBeHidden()
  await signInToday(page, accountA.email, env('STEADY_TEST_PASSWORD'))
  await expect.poll(() => completedInFocus('Вторая задача A'), { timeout: 30_000 }).toBe('f')
  await expect(deliveryNote(page, 'Вторая задача A')).toHaveCount(0, { timeout: 30_000 })
  await app.close()

  // A mark made offline meets marks from another device made meanwhile: Focus keeps its value,
  // and this Mac keeps its own with the conflict and does not let it change.
  page = await openToday(offlineEnv)
  await completion(page, 'Создано на Mac').check()
  // The note comes with the saved mark; the checkbox alone shows the request.
  await expect(deliveryNote(page, 'Создано на Mac')).toHaveText('Ожидает отправки')
  await app.close()
  await markFromAnotherDevice('Создано на Mac', true)
  await markFromAnotherDevice('Создано на Mac', false)
  page = await openToday({ ...process.env })
  await expect(deliveryNote(page, 'Создано на Mac')).toHaveText(
    'Конфликт: на сервере задача не выполнена',
    { timeout: 30_000 },
  )
  await expect(completion(page, 'Создано на Mac')).toBeChecked()
  await expect(completion(page, 'Создано на Mac')).toBeDisabled()
  expect(completedInFocus('Создано на Mac')).toBe('f')
  await app.close()
}

async function runSignOut() {
  // A profile of its own after a failure has to get the tasks first.
  await expect(accountList(app.window).getByText('Задача A с Focus')).toBeVisible()
  await app.close()
  // Signing out without a network with an unmark that waits: after the warning the Mac leaves
  // A, and the unmark stays with A until the next sign-in to A, which sends it.
  let page = await openToday(offlineEnv)
  await completion(page, 'Задача A с Focus').uncheck()
  await expect(deliveryNote(page, 'Задача A с Focus')).toHaveText('Ожидает отправки')
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click()
  await expect(page.getByRole('dialog')).toContainText(unsentWarning)
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Войти' })).toBeVisible()
  await expect(page.getByText('Задача A с Focus')).toHaveCount(0)
  await app.close()
  page = await openToday({ ...process.env })
  await expect(page.getByRole('button', { name: 'Войти' })).toBeVisible()
  await page.waitForTimeout(3000)
  expect(completedInFocus('Задача A с Focus')).toBe('t')
  await signInToday(page, accountA.email, env('STEADY_TEST_PASSWORD'))
  await expect.poll(() => completedInFocus('Задача A с Focus'), { timeout: 30_000 }).toBe('f')
  await expect(deliveryNote(page, 'Задача A с Focus')).toHaveCount(0, { timeout: 30_000 })
  await expect(completion(page, 'Задача A с Focus')).not.toBeChecked()
}

function tellAll() {
  console.log(
    'The packaged app received account tasks and marks live, kept them per account and offline, showed «Ожидает отправки» and «Войдите для синхронизации» until delivery and a conflict with its local value, warned before signing out or signing in to another account from a closed session with unsent changes, edited the title and the priority of an account task with a conflict, created a task from the draft of the account, undid a creation, deleted and restored a task with a conflict, kept a project with its tasks through an offline rename, the archive and a conflict of two names, kept subtasks with their parent through marks, a deletion and additions of two devices, searched the tasks of its account alone, and delivered tasks and marks to Focus, also after signing in to the account again.',
  )
}

try {
  await (named.length > 0 ? runNamed() : runAll())
  if (failed.length === 0 && named.length === 0) tellAll()
} finally {
  await app?.close()
  link?.stop()
  await Promise.all(scratches.map((path) => rm(path, { recursive: true, force: true })))
  if (failed.length > 0) {
    console.error(`Не прошли: ${failed.join(', ')}.`)
    process.exitCode = 1
  }
}
