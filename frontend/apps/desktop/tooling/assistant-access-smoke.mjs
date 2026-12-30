// Who may use the Assistant and what is kept of it (#335) in the packaged app: the guest, an account outside the
// beta, «Не сейчас» and «Разрешить», the past chats over a restart, turning it off with and without them, a changed
// text and another account. The service is a stub, see `assistant-fixture.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as playwrightExpect } from '@playwright/test'
import { createAssistantFixture } from '../../../tooling/assistant-fixture.mjs'
import { openPackagedApp } from './packaged-app.mjs'
import { startSessionFixture } from './session-fixture.mjs'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const scratch = await mkdtemp(join(tmpdir(), 'steady-assistant-access-smoke-'))
const service = createAssistantFixture({ isInBeta: false, isConsentGiven: false })
let fixture
let app
let page

const question = 'Что я не успел на этой неделе?'
const story = 'Расскажи подробно'
const phrase =
  'Завтра врач в 10, к среде собрать документы: паспорт и справка, по понедельникам зал'

const button = () => page.locator('.titlebar').getByRole('button', { name: 'Ассистент' })
const panel = () => page.getByRole('complementary', { name: 'Ассистент' })
const field = () => panel().getByRole('textbox', { name: 'Сообщение Ассистенту' })
const inPanel = (name) => panel().getByRole('button', { name, exact: true })
const consent = () => panel().getByRole('region', { name: 'Согласие' })
const replies = () => panel().locator('.assistant-text')
const past = () => panel().getByRole('region', { name: 'Прошлые чаты' }).getByRole('listitem')
const settings = () => page.getByRole('dialog', { name: 'Настройки' })
const section = () => settings().getByRole('region', { name: 'Ассистент' })
const dialogOf = (name) => page.getByRole('dialog', { name })

async function open(env) {
  app = await openPackagedApp(scratch, env)
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1280, height: 820 })
}
async function signIn(email, password) {
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog', { name: 'Вход в Steady' })
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden()
}
async function signOut() {
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  // Nothing waits to be sent, so it asks nothing more.
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click()
  await expect(page.getByRole('button', { name: 'Войти' })).toBeVisible()
}
async function openSettings(from) {
  await page.getByRole('button', { name: from, exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Настройки…' }).click()
  await expect(settings()).toBeVisible()
}
const closeSettings = async () => {
  await settings().getByRole('button', { name: 'Отмена' }).click()
  await expect(settings()).toBeHidden()
}
/** Neither the button nor ⌘J of the Assistant is there. */
async function expectNone() {
  await expect(button()).toHaveCount(0)
  await page.keyboard.press('Meta+j')
  await expect(panel()).toHaveCount(0)
}
async function ask(text, recording) {
  service.answersWith(recording)
  await field().fill(text)
  await field().press('Enter')
}

async function verifyBeta({ email, password, id }) {
  await expect(page.getByRole('heading', { name: 'Задач пока нет' })).toBeVisible({
    timeout: 30_000,
  })
  await expectNone()
  await openSettings('Войти')
  await expect(section()).toContainText('Доступно после входа в аккаунт')
  await expect(section().getByRole('button')).toHaveCount(0)
  await closeSettings()

  await signIn(email, password)
  await openSettings('Аккаунт')
  await expect(section()).toContainText('Пока доступен только участникам беты')
  await expect(section().getByRole('button')).toHaveCount(0)
  await closeSettings()
  await expectNone()

  // The team lets the account in, and the same session finds the Assistant.
  await service.setInBeta(id, true)
  await openSettings('Аккаунт')
  await expect(section()).toContainText('Отключён')
  await expect(section()).toContainText('Ваши данные никуда не отправляются')
  await closeSettings()
}

async function verifyConsent() {
  await button().click()
  await expect(consent()).toContainText('Ассистенту нужны ваши задачи')
  await expect(consent()).toContainText(
    'Ваши сообщения, задачи, заметки, проекты, метки и результаты фокуса, а также дата, время и часовой пояс',
  )
  await expect(consent()).toContainText(
    'OpenRouter, а через него – Cohere или Mistral для ответов и Cohere для поиска по заметкам',
  )
  await expect(consent()).toContainText(
    'названия и заметки всех задач отправляются сразу после разрешения и при каждой правке. ' +
      'Чаты хранятся на сервере Steady, пока вы их не удалите',
  )
  await expect(consent()).toContainText('Ничего без вашего нажатия')
  await expect(field()).toHaveCount(0)
  // The key that opened it cannot consent by itself.
  await expect(inPanel('Разрешить')).not.toBeFocused()
  await inPanel('Не сейчас').click()
  await expect(panel()).toHaveCount(0)

  // «Включить…» of the settings leads to the same question.
  await openSettings('Аккаунт')
  await section().getByRole('button', { name: 'Включить…' }).click()
  await expect(settings()).toBeHidden()
  await inPanel('Разрешить').click()
  await expect(field()).toBeFocused()
  await expect(panel().getByRole('heading', { name: 'Чем помочь?' })).toBeVisible()
  expect(service.asked).toHaveLength(0)
}

async function verifyPastChats(env) {
  await inPanel('Прошлые чаты').click()
  await expect(panel().getByText('Прошлых чатов нет')).toBeVisible()
  await inPanel('Вернуться к чату').click()
  await expect(field()).toBeFocused()

  await ask(question, 'answer')
  // Only then the service has the question.
  await expect(replies()).toHaveText('На этой неделе остались')
  service.writeOn()
  await expect(replies().getByRole('listitem')).toHaveCount(4)
  service.ages(question, 1)
  await field().fill('Черновик')
  await inPanel('Новый чат').click()
  await expect(panel().getByRole('heading', { name: 'Чем помочь?' })).toBeVisible()
  await expect(field()).toHaveValue('Черновик')
  await ask(phrase, 'proposal')
  await expect(panel().getByRole('button', { name: 'Добавить 3' })).toBeVisible()

  await inPanel('Прошлые чаты').click()
  await expect(past()).toHaveCount(2)
  await expect(past().first()).toContainText(phrase)
  await expect(past().first()).toContainText('Открыт сейчас')
  await expect(past().last()).toContainText('Вчера')
  await past().last().getByRole('button', { name: question }).first().click()
  await expect(replies().getByRole('listitem')).toHaveCount(4)

  // Another device goes on with it while this window is behind the others, and while the panel is closed.
  await service.goesOn(question, 'stopped')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(replies()).toHaveCount(2)
  await expect(panel().getByText(story)).toBeVisible()
  await button().click()
  await expect(panel()).toHaveCount(0)
  await service.goesOn(question, 'answer')
  await button().click()
  await expect(replies()).toHaveCount(3)

  // The next start opens the same chat, and the list is the one of the service.
  await app.close()
  app = undefined
  await open(env)
  await button().click()
  await expect(panel().getByText(question).first()).toBeVisible()
  await inPanel('Прошлые чаты').click()
  await expect(past()).toHaveCount(2)
  await inPanel('Вернуться к чату').click()
}

async function verifyTurningOff() {
  // In the middle of a reply: nothing is sent from then on.
  await inPanel('Новый чат').click()
  await ask(story, 'stopped')
  await expect(replies()).toHaveText('Начну с начала.')
  await openSettings('Аккаунт')
  await expect(section()).toContainText('Включён')
  await expect(section()).toContainText(
    'метки, результаты фокуса, дата, время и часовой пояс отправляются OpenRouter, Cohere и Mistral',
  )
  const turnOff = section().getByRole('button', { name: 'Отключить…' })
  await turnOff.click()
  const dialog = dialogOf('Отключить Ассистента?')
  await expect(dialog).toContainText('3 чата останутся в аккаунте')
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await dialog.getByRole('button', { name: 'Отмена' }).click()
  await expect(section()).toContainText('Включён')

  service.setReachable(false)
  await turnOff.click()
  await dialog.getByRole('button', { name: 'Отключить', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Не удалось отключить.')
  service.setReachable(true)
  await dialog.getByRole('button', { name: 'Отключить', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(section()).toContainText('Отключён')
  await closeSettings()
  await expect(consent()).toBeVisible()
  const sent = service.asked.length

  // A past chat is there to read: nothing in it sends or applies.
  await inPanel('Прошлые чаты').click()
  await past().getByRole('button', { name: phrase }).first().click()
  await expect(panel()).toContainText('Ничего не изменилось')
  await expect(panel()).toContainText('Ассистент отключён. Чтобы писать, нужно ваше согласие.')
  await expect(field()).toHaveCount(0)
  for (const name of ['Добавить 3', 'Не надо', 'Отправить'])
    await expect(inPanel(name)).toHaveCount(0)
  await inPanel('Прошлые чаты').click()
  await past().getByRole('button', { name: story }).first().click()
  await expect(panel().getByText('Остановлено')).toBeVisible()
  await expect(inPanel('Повторить')).toHaveCount(0)

  // Deleted without the consent: the open one leaves the question behind.
  await inPanel('Прошлые чаты').click()
  await inPanel(`Удалить чат «${story}»`).click()
  const deletion = dialogOf('Удалить чат?')
  await expect(deletion).toContainText(`«${story}» исчезнет на всех устройствах`)
  await deletion.getByRole('button', { name: 'Оставить' }).click()
  await expect(past()).toHaveCount(3)
  await inPanel(`Удалить чат «${story}»`).click()
  await deletion.getByRole('button', { name: 'Удалить' }).click()
  await expect(deletion).toBeHidden()
  await expect(past()).toHaveCount(2)

  // «Включить…» asks, and the chat that was read goes on.
  await past().getByRole('button', { name: phrase }).first().click()
  await inPanel('Включить…').click()
  await expect(consent()).toBeVisible()
  expect(service.asked).toHaveLength(sent)
  await inPanel('Разрешить').click()
  await expect(panel().getByRole('button', { name: 'Добавить 3' })).toBeVisible()
  await expect(field()).toBeFocused()
}

/** Another text or another recipient: the consent does not go over to it. */
async function verifyChangedText() {
  service.changesConsent(' Ещё один получатель.')
  await field().fill('Кому это уйдёт?')
  const sent = service.asked.length
  await field().press('Enter')
  await expect(consent()).toContainText('Ещё один получатель.')
  expect(service.asked).toHaveLength(sent)
  await inPanel('Разрешить').click()
  // The message that was not sent waits in the field.
  await expect(field()).toHaveValue('Кому это уйдёт?')
  await field().fill('')
}

async function verifyOtherAccount({ email, password, id }) {
  await signOut()
  await expectNone()
  await service.setInBeta(id, true)
  await signIn(email, password)
  await expect(button()).toBeVisible()
  await button().click()
  await expect(consent()).toBeVisible()
  await inPanel('Прошлые чаты').click()
  await expect(panel().getByText('Прошлых чатов нет')).toBeVisible()
  await signOut()
}

async function verifyDeletingAll({ email, password, id }) {
  await signIn(email, password)
  await button().click()
  await expect(panel().getByText(phrase)).toBeVisible()
  await openSettings('Аккаунт')
  await section().getByRole('button', { name: 'Отключить…' }).click()
  const dialog = dialogOf('Отключить Ассистента?')
  await dialog.getByText('Удалить историю чатов').click()
  await expect(dialog).toContainText('2 чата исчезнут, вернуть их нельзя')
  await dialog.getByRole('button', { name: 'Отключить и удалить' }).click()
  await expect(dialog).toBeHidden()
  await closeSettings()
  await inPanel('Прошлые чаты').click()
  await expect(panel().getByText('Прошлых чатов нет')).toBeVisible()

  // Out of the beta: the open panel goes away with the button.
  await service.setInBeta(id, false)
  await openSettings('Аккаунт')
  await expect(section()).toContainText('Пока доступен только участникам беты')
  await closeSettings()
  await expectNone()
}

try {
  fixture = await startSessionFixture(scratch, { assistant: service })
  const { STEADY_TEST_PASSWORD: password, ...fixtureEnv } = fixture.env
  const env = { ...process.env, ...fixtureEnv }
  const [a, b] = fixture.accounts.map((account) => ({ ...account, password }))
  await open(env)
  await verifyBeta(a)
  await verifyConsent()
  await verifyPastChats(env)
  await verifyTurningOff()
  await verifyChangedText()
  await verifyOtherAccount(b)
  await verifyDeletingAll(a)
  console.log(
    'Packaged fixture verified the access to the Assistant: the guest, the beta, the consent, the past chats, turning it off and another account.',
  )
} finally {
  await app?.close()
  fixture?.close()
  await rm(scratch, { recursive: true, force: true })
}
