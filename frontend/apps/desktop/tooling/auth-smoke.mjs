import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { verifyRegistration } from './auth-registration.mjs'
import {
  guestImport,
  leaveGuestData,
  newTitle,
  typeUnsavedDraft,
  unsaved,
  whileLocked,
} from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'
import { startSessionFixture } from './session-fixture.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-account-smoke-'))
let fixture
let app
let testPassword = ''

async function openToday(env, directory = scratch) {
  app = await openPackagedApp(directory, env)
  app.window.setDefaultTimeout(15000)
  return app.window
}

// The signed-in account, or the kind of the account context otherwise.
async function readAccount(page) {
  const context = await page.evaluate(() => window.steady.getAccountContext())
  return context.kind === 'signedIn' ? context.account : context.kind
}

async function verifyAccount(page, expected) {
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  expect(await readAccount(page)).toEqual(expected)
  await expect(page.getByRole('dialog').getByText(expected.email, { exact: true })).toBeVisible()
}

async function signIn(page, address, { tryWrongPassword = false } = {}) {
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog', { name: 'Вход в Steady' })
  await form.getByLabel('Email').fill(address)
  if (tryWrongPassword) {
    await form.getByLabel('Пароль').fill(testPassword + '-incorrect')
    await form.getByRole('button', { name: 'Войти' }).click()
    await expect(form.getByRole('alert')).toHaveText('Проверьте email и пароль.', {
      timeout: 15000,
    })
  }
  await form.getByLabel('Пароль').fill(testPassword)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form, 'Successful sign-in for ' + address).toBeHidden({ timeout: 15000 })
}

const guestTask = 'Задача гостя'
const guestCompletion = (page) => page.getByRole('checkbox', { name: 'Выполнено: ' + guestTask })

// An account sees its own tasks, never the guest's.
async function expectAccountTasks(page) {
  await expect(page.getByLabel('Новая задача')).toBeVisible()
  await expect(guestCompletion(page)).toHaveCount(0)
}

const accountTask = 'Задача аккаунта A'

const guestDraft = 'Черновик гостя'

const shelf = (page) => page.getByRole('region', { name: 'Активная сессия фокуса' })
const inShelf = (page, name) => shelf(page).getByRole('button', { name, exact: true })
const rail = (page, name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
/** The seconds a session shows, also behind a dialog. */
async function shownSeconds(page) {
  const timer = page
    .getByRole('region', { name: 'Активная сессия фокуса', includeHidden: true })
    .getByRole('timer', { includeHidden: true })
  const [minutes, seconds] = (await timer.textContent()).split(':')
  return Number(minutes) * 60 + Number(seconds)
}
/** What the session of A showed as A left. */
let leftSeconds = 0
const taskFile = (...space) => join(scratch, 'profile', ...space, 'tasks.sqlite')

// Signing in closes the guest's space: the draft it could not save asks first.
async function verifySignInKeepsDraft(page, email, password) {
  await whileLocked(taskFile('guest'), async () => {
    await typeUnsavedDraft(page, guestDraft)
    await page.getByRole('button', { name: 'Войти' }).click()
    const form = page.getByRole('dialog', { name: 'Вход в Steady' })
    await form.getByLabel('Email').fill(email)
    await form.getByLabel('Пароль').fill(password)
    await form.getByRole('button', { name: 'Войти' }).click()
    await unsaved(page).getByRole('button', { name: 'Остаться' }).click()
    await expect(unsaved(page)).toBeHidden()
    expect(await readAccount(page)).toBe('guest')
    await form.getByRole('button', { name: 'Войти' }).click()
    await expect(unsaved(page)).toBeVisible()
  })
  await unsaved(page).getByRole('button', { name: 'Повторить' }).click()
  // Nothing goes into the account without consent.
  await expect(guestImport(page)).toContainText(email)
  await expect(guestImport(page).getByRole('listitem')).toHaveText(['Задачи 1 задача'])
  await leaveGuestData(page)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect((await readAccount(page)).email).toBe(email)
}

/** Opens the list from the sidebar. */
async function openList(page, name) {
  await page.getByRole('button', { name, exact: true }).press('Enter')
  await expectList(page, name)
}

const expectList = (page, name) => expect(page.getByRole('heading', { level: 1 })).toHaveText(name)

async function verifyConcurrentRefresh(page, account) {
  const initial = fixture.refreshFor(account)
  expect(initial).toBeTruthy()
  expect(fixture.refreshes).toEqual([])
  fixture.expireAccess()
  const contexts = await page.evaluate(() =>
    Promise.all([window.steady.getAccountContext(), window.steady.getAccountContext()]),
  )
  expect(contexts.map((context) => context.account)).toEqual([account, account])
  expect(fixture.refreshes).toEqual([initial])
}

async function verifyDeferredLogout(env, reopened, latestA, scopeA) {
  const [accountA, accountB] = fixture.accounts
  await expect.poll(() => fixture.logoutAttempts).toContain(latestA)
  await signIn(reopened, accountB.email, { tryWrongPassword: true })
  // A refusal is not remembered (Q20 (#136)).
  await leaveGuestData(reopened)
  // Commands of the scope of A no longer reach any task space.
  await expect(
    reopened.evaluate(
      (scope) => window.steady.createTask(scope, { title: 'Задача A', day: null }),
      scopeA,
    ),
  ).rejects.toThrow()
  await expectAccountTasks(reopened)
  await expect(reopened.getByText(accountTask)).toHaveCount(0)
  // Neither the session of A nor the one of the guest is in B.
  await expect(shelf(reopened)).toHaveCount(0)
  // B starts in Today: neither the place of A nor the guest's shows.
  await expectList(reopened, 'Сегодня')
  await verifyAccount(reopened, accountB)
  await app.close()
  app = undefined

  const attempts = fixture.logoutAttempts.length
  const next = await openToday(env)
  await verifyAccount(next, accountB)
  await expect.poll(() => fixture.logoutAttempts.length).toBeGreaterThan(attempts)
  fixture.acceptRevocations(true)
  await next.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => fixture.revoked).toEqual([latestA])
  fixture.expireAccess()
  expect(await readAccount(next)).toEqual(accountB)

  const latestB = fixture.refreshFor(accountB)
  expect(latestB).toBeTruthy()
  fixture.acceptRevocations(false)
  await next.getByRole('button', { name: 'Выйти' }).click()
  await expect.poll(() => fixture.logoutAttempts).toContain(latestB)
  await app.close()
  app = undefined
  fixture.acceptRevocations(true)
  const guest = await openToday(env)
  await expect.poll(() => fixture.revoked).toEqual([latestA, latestB])
  await signIn(guest, accountA.email)
  // The guest moves into A: a file that cannot be written fails it, and the repeat ends it.
  await expect(guestImport(guest)).toContainText('1 задача')
  await whileLocked(taskFile('guest'), async () => {
    await guestImport(guest).getByRole('button', { name: 'Перенести', exact: true }).click()
    await expect(guestImport(guest).getByRole('alert')).toHaveText(
      'Не удалось перенести данные. Повторите попытку.',
      { timeout: 60_000 },
    )
  })
  await guestImport(guest).getByRole('button', { name: 'Повторить' }).click()
  await expect(guestImport(guest)).toHaveCount(0, { timeout: 30_000 })
  await openList(guest, 'Выполненные')
  await expect(guestCompletion(guest)).toBeChecked()
  await openList(guest, 'Все задачи')
  await expectAccountTasks(guest)
  // The session of A waited on a pause all the time and goes on from there.
  await expect(inShelf(guest, 'Продолжить')).toBeVisible()
  await expect(shelf(guest)).toContainText(accountTask)
  expect(Math.abs((await shownSeconds(guest)) - leftSeconds)).toBeLessThanOrEqual(1)
  await inShelf(guest, 'Продолжить').click()
  await expect.poll(() => shownSeconds(guest)).toBeGreaterThan(leftSeconds + 1)
  // A keeps its place and its task, which waits in its file for delivery, across the other
  // sign-ins.
  await expectList(guest, 'Все задачи')
  await expect(
    guest.getByRole('region', { name: 'Все задачи', exact: true }).getByText(accountTask),
  ).toBeVisible()
  // An older renderer may have left these unverified values in this profile.
  await guest.evaluate((owner) => {
    localStorage.setItem('steady.last-account', JSON.stringify(owner))
    localStorage.setItem(
      'steady.demo-task.' + owner.id,
      JSON.stringify({ time: '18:30', completed: true }),
    )
  }, accountB)
  await app.close()
  app = undefined
  await writeFile(join(scratch, 'profile', 'account-session.enc'), 'Unreadable test vault')
  const locked = await openToday(env)
  await locked.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await expect(locked.getByRole('alert')).toBeVisible()
  await expect(locked.getByText(accountB.email, { exact: true })).toHaveCount(0)
  await expect(locked.locator('[aria-label="Задачи на сегодня"]')).toHaveCount(0)
}

try {
  fixture = await startSessionFixture(scratch)
  const {
    STEADY_TEST_EMAIL: email,
    STEADY_TEST_PASSWORD: password,
    STEADY_TEST_ACCOUNT_ID: id,
    ...env
  } = { ...process.env, ...fixture.env }
  testPassword = password
  const accountA = { email, id }
  const page = await openToday(env)
  const quickAdd = page.getByLabel('Новая задача')
  await quickAdd.fill(guestTask)
  await quickAdd.press('Enter')
  const completed = guestCompletion(page)
  await completed.press('Space')
  await expect(completed).toBeChecked()
  await openList(page, 'Следующие 7 дней')
  fixture.acceptSignIn(false)
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form.getByRole('alert')).toHaveText('Не удалось войти. Повторите попытку.')
  await expect(form.getByLabel('Email')).toHaveValue(email)
  await page.keyboard.press('Escape')
  await expect(completed).toBeChecked()
  fixture.acceptSignIn(true)
  await verifySignInKeepsDraft(page, email, password)
  // The account has its own place: the first one is Today, whatever list the guest was in.
  await expectList(page, 'Сегодня')
  // The fixture has no PowerSync: the tasks of the account have not reached this Mac yet.
  await expect(
    page.getByRole('heading', { name: 'Нет связи. Задачи загрузятся, когда появится сеть.' }),
  ).toBeVisible()
  await expect(guestCompletion(page)).toHaveCount(0)
  await quickAdd.fill(accountTask)
  await quickAdd.press('Enter')
  await expectAccountTasks(page)
  await openList(page, 'Все задачи')
  await verifyAccount(page, accountA)
  await verifyConcurrentRefresh(page, accountA)
  await page.getByRole('button', { name: 'Готово' }).click()
  await app.close()
  app = undefined
  fixture.expireAccess()
  fixture.acceptRefresh(false)

  const reopened = await openToday(env)
  await expectList(reopened, 'Все задачи')
  await reopened.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await expect(reopened.getByRole('alert')).toHaveText('Не удалось проверить аккаунт в Focus.')
  await expectAccountTasks(reopened)
  fixture.acceptRefresh(true)
  await reopened.getByRole('button', { name: 'Повторить' }).click()
  await expect(reopened.getByRole('alert')).toBeHidden()
  await reopened.getByRole('button', { name: 'Готово' }).click()
  await verifyAccount(reopened, accountA)
  const latestA = fixture.refreshFor(accountA)
  const scopeA = (await reopened.evaluate(() => window.steady.getAccountContext())).scope
  expect(fixture.refreshes).toHaveLength(2)
  expect(latestA).toBeTruthy()
  await expectAccountTasks(reopened)
  await reopened.getByRole('button', { name: 'Готово' }).click()
  // The stopwatch of A is on as A leaves (#194).
  await reopened.getByRole('button', { name: 'Инструменты времени: ' + accountTask }).click()
  await reopened.getByRole('menuitem', { name: 'Секундомер', exact: true }).click()
  await expect.poll(() => shownSeconds(reopened)).toBeGreaterThanOrEqual(2)
  await whileLocked(taskFile('accounts', accountA.id), async () => {
    await typeUnsavedDraft(reopened, 'Черновик A')
    await reopened.getByRole('button', { name: 'Аккаунт', exact: true }).click()
    await reopened.getByRole('button', { name: 'Выйти' }).click()
    await unsaved(reopened).getByRole('button', { name: 'Не сохранять' }).click()
  })
  // The fixture has no PowerSync: the task of A waits in its file, and leaving A warns of it.
  const warning = reopened.getByRole('dialog')
  await expect(warning).toContainText('Изменения задач ещё не отправлены.')
  leftSeconds = await shownSeconds(reopened)
  await warning.getByRole('button', { name: 'Выйти' }).click()
  await expect(reopened.getByRole('button', { name: 'Войти' })).toBeVisible()
  expect(await readAccount(reopened)).toBe('guest')
  // Back as a guest, the guest's own list shows the guest's task again and none of A.
  await expectList(reopened, 'Следующие 7 дней')
  await expect(guestCompletion(reopened)).toBeChecked()
  await expect(reopened.getByText(accountTask)).toHaveCount(0)
  // The draft the sign-in saved is still the guest's.
  await reopened.keyboard.press('Meta+n')
  await expect(newTitle(reopened)).toHaveValue(guestDraft)
  await newTitle(reopened).press('Escape')
  // The guest does not see the session of A and starts their own.
  await expect(shelf(reopened)).toHaveCount(0)
  await rail(reopened, 'Фокус').click()
  await reopened.getByRole('radio', { name: 'Секундомер', exact: true }).check({ force: true })
  await reopened.getByRole('button', { name: 'Начать', exact: true }).click()
  await expect(shelf(reopened)).toContainText('Без задачи')
  await verifyDeferredLogout(env, reopened, latestA, scopeA)
  await app.close()
  app = undefined
  // A new profile: the vault of the first one is spoilt by now.
  const registering = join(scratch, 'registering')
  await mkdir(registering)
  await verifyRegistration(await openToday(env, registering), fixture, registering)
  console.log(
    'Packaged fixture verified single refresh, rotation after restart, guest/A/B isolation of tasks and the last place, deferred logout on reconnect and startup, registration with a code and password reset.',
  )
} catch (error) {
  if (app)
    console.error(
      await app.window
        .locator('body')
        .innerText()
        .catch(() => 'Window closed'),
    )
  // Playwright may include the current form values in a failed assertion's page snapshot.
  const message = error instanceof Error ? error.message : String(error)
  throw new Error(testPassword ? message.replaceAll(testPassword, '[redacted]') : message)
} finally {
  await app?.close()
  fixture?.close()
  await rm(scratch, { recursive: true, force: true })
}
