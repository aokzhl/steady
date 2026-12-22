// The note of a guest task in the packaged app (#154): its format, saving by itself, failures and
// «Новая задача». Run by `smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-task-note-'))
const guestFile = join(scratch, 'profile', 'guest', 'tasks.sqlite')
const services = await unavailableServices()
const env = {
  ...process.env,
  STEADY_SSO_ORIGIN: services.origin,
  STEADY_FOCUS_ORIGIN: services.origin,
  STEADY_SYNC_ORIGIN: services.origin,
}
let app
let page

async function open() {
  app = await openPackagedApp(scratch, env)
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByRole('main').getByRole('button', { name: 'Новая задача' })).toBeVisible()
}

const row = (title) => page.getByRole('main').getByRole('button', { name: title, exact: true })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const titleOfDetails = () => details().getByRole('textbox', { name: 'Название задачи' })
const note = () => page.getByRole('textbox', { name: 'Заметка', exact: true })
const section = () => page.getByRole('region', { name: 'Заметка', exact: true })
const saved = () => expect(section().getByText('Сохранено', { exact: true })).toBeVisible()
const menu = () => page.getByRole('toolbar', { name: 'Форматирование' })
const format = (name) => menu().getByRole('button', { name, exact: true })
const address = () => page.getByRole('textbox', { name: 'Адрес ссылки' })
const press = (keys) => page.keyboard.press(keys)
const type = (text) => page.keyboard.type(text)

/** The task as the package gives it to the details, by its title. */
const stored = (title) =>
  page.evaluate(async (title) => {
    const { scope } = await window.steady.getAccountContext()
    const once = (watch) =>
      new Promise((resolve) => {
        const stop = watch((value) => {
          stop()
          resolve(value)
        })
      })
    const items = await once((listener) =>
      window.steady.watchTaskList(scope, 'all', '2026-01-01', listener),
    )
    const { id } = items.find((item) => item.title === title)
    return once((listener) => window.steady.watchTask(scope, id, listener))
  }, title)
const noteOf = (title) => expect.poll(async () => (await stored(title)).note)
const setNote = async (title, text) => {
  const { taskId } = await stored(title)
  await page.evaluate(
    async ([task, text]) => {
      const { scope } = await window.steady.getAccountContext()
      await window.steady.setTaskNote(scope, task, text, undefined)
    },
    [taskId, text],
  )
}

async function quickAdd(title) {
  const line = page.getByRole('textbox', { name: 'Новая задача' })
  await line.fill(title)
  await line.press('Enter')
  await expect(line).toHaveValue('')
}

async function openTask(title) {
  await row(title).click()
  await expect(titleOfDetails()).toHaveValue(title)
}

/** Pastes as another app gives the text; the clipboard of the user stays as it is. */
const paste = (html, text) =>
  note().evaluate(
    (editor, [html, text]) => {
      const data = new DataTransfer()
      if (html) data.setData('text/html', html)
      data.setData('text/plain', text)
      const event = { clipboardData: data, bubbles: true, cancelable: true }
      editor.dispatchEvent(new ClipboardEvent('paste', event))
    },
    [html, text],
  )

/** The plain text the editor gives the clipboard for its selection; that of the user stays. */
const copied = () =>
  note().evaluate((editor) => {
    const clipboardData = new DataTransfer()
    const event = { clipboardData, bubbles: true, cancelable: true }
    editor.dispatchEvent(new ClipboardEvent('copy', event))
    return clipboardData.getData('text/plain')
  })

try {
  await open()
  const task = 'Подготовить экран'
  const other = 'Купить хлеб'
  await quickAdd(other)
  await quickAdd(task)
  await openTask(task)

  // An empty note says what it is for and has nothing saved to tell.
  await expect(note().locator('[data-placeholder="Добавить заметку"]')).toBeVisible()
  await expect(section().getByText('Сохранено')).toHaveCount(0)
  await expect(menu()).toHaveCount(0)

  // Typing: lists from their signs, Enter for the next line, the keys and the menu for the format.
  await note().click()
  await type('Собрать ')
  await press('Meta+b')
  await type('две версии')
  await press('Meta+b')
  await type(' экрана\n- Проверить контраст\nПосмотреть вид\n\nБриф: макет\n1. раз\nдва')
  await expect(section().getByText('Сохраняется…')).toBeVisible()
  await saved()
  await expect(note().locator('strong')).toHaveText('две версии')
  await expect(note().locator('ul > li')).toHaveText(['Проверить контраст', 'Посмотреть вид'])
  await expect(note().locator('ol > li')).toHaveText(['раз', 'два'])
  await note().getByText('Проверить контраст').click()
  await press('Meta+ArrowRight')
  await expect(menu()).toHaveCount(0)
  await press('Alt+Shift+ArrowLeft')
  await expect(menu()).toBeVisible()
  await format('Выделение').click()
  await expect(format('Выделение')).toHaveAttribute('aria-pressed', 'true')
  await expect(note().locator('mark')).toHaveText('контраст')
  // Escape puts the menu away and only then leaves the task.
  await press('Escape')
  await expect(menu()).toHaveCount(0)
  await expect(note()).toBeFocused()
  await note().getByText('Бриф: макет').click()
  await press('Meta+ArrowRight')
  await press('Alt+Shift+ArrowLeft')
  await press('Meta+Shift+k')
  await expect(address()).toBeFocused()
  await type('javascript:alert(1)')
  await press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Введите адрес сайта или почты.')
  await address().fill('example.com/brief')
  await press('Enter')
  await expect(note()).toBeFocused()
  await expect(note().getByRole('link', { name: 'макет' })).toBeVisible()
  await press('ArrowRight')
  await saved()
  const written = [
    'Собрать **две версии** экрана',
    '- Проверить ==контраст==',
    '- Посмотреть вид',
    'Бриф: [макет](https://example.com/brief)',
    '1. раз',
    '2. два',
  ].join('\n')
  await noteOf(task).toBe(written)

  // A part of one item is copied as its text alone, several lines with the signs of their lists.
  const item = note().getByText('Посмотреть вид')
  await item.click()
  await press('Meta+ArrowRight')
  await press('Alt+Shift+ArrowLeft')
  await expect.poll(copied).toBe('вид')
  await press('ArrowRight')
  await press('Shift+Meta+ArrowUp')
  await expect
    .poll(copied)
    .toBe('Собрать две версии экрана\n- Проверить контраст\n- Посмотреть вид')
  await press('ArrowRight')

  // A click puts the caret into the link, ⌘ with it opens the link outside, not in the window.
  const link = note().getByRole('link', { name: 'макет' })
  const address0 = page.url()
  await link.click()
  await link.click({ modifiers: ['Meta'] })
  await expect
    .poll(() => app.log.some((line) => line === 'Steady opens https://example.com/brief'))
    .toBe(true)
  expect(page.url()).toBe(address0)
  await expect(page.evaluate(() => window.steady.openLink('file:///etc/passwd'))).rejects.toThrow(
    'Неизвестный адрес ссылки.',
  )

  // Text of an input method is one text, and its Escape stays with it.
  const input = await page.context().newCDPSession(page)
  await note().getByText('Собрать').click()
  await press('Meta+ArrowRight')
  await type(' ')
  for (const text of ['に', 'にほ', 'にほん'])
    await input.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    })
  await input.send('Input.insertText', { text: '日本' })
  await noteOf(task).toBe(written.replace('экрана', 'экрана 日本'))

  // What is typed right before choosing another task, or ⌘N, is saved without waiting.
  await type('!')
  await row(other).click()
  await expect(titleOfDetails()).toHaveValue(other)
  await expect(note()).toHaveText('')
  await noteOf(task).toBe(written.replace('экрана', 'экрана 日本!'))
  await openTask(task)
  await note().getByText('Собрать').click()
  await press('Meta+ArrowRight')
  await press('Backspace')
  await type('nk ')
  await press('Meta+n')
  await expect(form()).toBeVisible()
  await noteOf(task).toBe(written.replace('экрана', 'экрана 日本nk '))
  await press('Escape')
  await expect(form()).toBeHidden()

  // The same text with the same format after a restart.
  await openTask(task)
  const shown = await note().innerHTML()
  await app.close()
  await open()
  await openTask(task)
  await expect(note().locator('mark')).toHaveText('контраст')
  expect(await note().innerHTML()).toBe(shown)

  // Without a write the text stays, also while another task is open, and leaving the app asks.
  await whileLocked(guestFile, async () => {
    await note().getByText('два').click()
    await press('Meta+ArrowRight')
    await type(' три')
    await expect(section().getByRole('alert')).toHaveText('Не сохранено', { timeout: 15_000 })
    await row(other).click()
    await expect(titleOfDetails()).toHaveValue(other)
    await openTask(task)
    await expect(note().locator('ol > li')).toHaveText(['раз', 'два три'])
    await expect(section().getByRole('alert')).toHaveText('Не сохранено')
    app.quit()
    const leave = page.getByRole('dialog', { name: 'Ввод не сохранён' })
    await expect(leave).toBeVisible({ timeout: 15_000 })
    await leave.getByRole('button', { name: 'Остаться' }).click()
    await expect(leave).toBeHidden()
  })
  await section().getByRole('button', { name: 'Повторить' }).click()
  await saved()
  await expect(section().getByRole('alert')).toHaveCount(0)
  await noteOf(task).toMatch(/2\. два три$/)
  /** Quits a new run with ` ${text}` typed at the end of the note while it cannot be written. */
  const quitWithUnsaved = async (text, answer) => {
    await app.close()
    await open()
    await openTask(task)
    let leave
    await whileLocked(guestFile, async () => {
      await note().getByText('два три').click()
      await press('Meta+ArrowRight')
      await type(' ' + text)
      await expect(section().getByRole('alert')).toHaveText('Не сохранено', { timeout: 15_000 })
      app.quit()
      leave = page.getByRole('dialog', { name: 'Ввод не сохранён' })
      await expect(leave).toBeVisible({ timeout: 15_000 })
      await answer(leave)
    })
    return leave
  }
  // «Повторить» stays while the note cannot be written, then saves it and quits.
  const retry = (leave) => leave.getByRole('button', { name: 'Повторить' })
  const waiting = await quitWithUnsaved('четыре', async (leave) => {
    await retry(leave).click()
    await expect(retry(leave)).not.toHaveAttribute('aria-disabled', { timeout: 15_000 })
    await expect(leave).toBeVisible()
  })
  await retry(waiting).click()
  await app.quitted
  await app.close()
  await open()
  await noteOf(task).toMatch(/2\. два три четыре$/)
  // «Не сохранять» quits without the text.
  await quitWithUnsaved('пять', async (leave) => {
    await leave.getByRole('button', { name: 'Не сохранять' }).click()
    await app.quitted
  })
  await app.close()
  await open()
  await noteOf(task).toMatch(/2\. два три четыре$/)
  // Text that can be saved when the user quits is saved without a question.
  await openTask(task)
  await note().getByText('два три').click()
  await press('Meta+ArrowRight')
  await type(' пять')
  app.quit()
  await app.quitted
  await app.close()
  await open()
  await noteOf(task).toMatch(/2\. два три четыре пять$/)

  // What the format does not know shows as text and stays as it was written.
  const foreign = '# План\n> цитата `код`\n==**важно**==\n1. один\n1. ещё один\n[нет](адреса'
  await setNote(other, foreign)
  await openTask(other)
  await expect(note()).toContainText('# План')
  await expect(note()).toContainText('[нет](адреса')
  await note().getByText('[нет](адреса').click()
  await press('Meta+ArrowRight')
  await type('!')
  await noteOf(other).toBe(foreign + '!')

  // Pasted from a page, Word and as plain text.
  await press('Meta+a')
  await paste(
    '<h1>Отчёт</h1><p>Есть <b>важное</b><br>и <a href="https://a.example/x">адрес</a>, <a href="javascript:x()">нет</a></p><ul><li>раз<ul><li>внутри</li></ul></li><ul><li>рядом</li></ul></ul><table><caption>Итоги</caption><tr><td>a</td><td>b</td></tr></table>',
    'plain',
  )
  await noteOf(other).toBe(
    'Отчёт\nЕсть **важное**\nи [адрес](https://a.example/x), нет\n- раз\n- внутри\n- рядом\nИтоги\na b',
  )
  await press('Meta+a')
  const wordItem = (sign, text) =>
    `<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>${sign}<span>&nbsp;&nbsp;</span></span><![endif]>${text}<o:p></o:p></p>`
  await paste(
    `<html><body><p class=MsoNormal><span style='background:yellow;mso-highlight:yellow'>Маркер</span><o:p></o:p></p>${wordItem('·', 'Пункт')}${wordItem('1.', 'Первый')}${wordItem('2.', 'Второй')}<p class=MsoNormal><o:p>&nbsp;</o:p></p></body></html>`,
    'plain',
  )
  await noteOf(other).toBe('==Маркер==\n- Пункт\n1. Первый\n2. Второй\n')
  await press('Meta+a')
  await paste('', 'if a == b == c:\r\n\r\n- пункт\n**как есть**')
  await noteOf(other).toBe('if a \\== b \\== c:\n\n- пункт\n\\**как есть\\**')
  await expect(note()).toContainText('if a == b == c:')

  // A note of 50 000 characters works; a longer one stays in the editor and says what to correct.
  await setNote(task, '- длинная строка заметки, которая переносится\n'.repeat(1086).trimEnd())
  await openTask(task)
  await expect(note().locator('li')).toHaveCount(1086)
  await note().locator('li').first().click()
  await press('Meta+ArrowRight')
  await type('!')
  await saved()
  await noteOf(task).toMatch(/^- длинная строка[^\n]*!/)
  await paste('', 'я'.repeat(100))
  await expect(section().getByText('Не сохранено')).toBeVisible()
  await expect(page.locator('p[role=alert]')).toHaveText(
    /^Сократите заметку до 50\s000 символов\. Сейчас 50\s\d{3}\.$/,
  )
  await expect(note()).toContainText('я'.repeat(100))
  await press('Meta+z')
  await saved()
  await expect(page.locator('p[role=alert]')).toHaveCount(0)
  for (const width of [1440, 900, 480]) {
    await page.setViewportSize({ width, height: 820 })
    await expect(details()).toBeVisible()
    expect(await fitsWidth(details())).toBe(true)
    await expect(details().getByRole('button', { name: 'Удалить задачу' })).toBeInViewport()
  }
  await page.setViewportSize({ width: 1440, height: 900 })

  // The note of a deleted task can only be read, and comes back with it.
  await setNote(task, written)
  await openTask(other)
  await openTask(task)
  await details().getByRole('button', { name: 'Удалить задачу' }).click()
  await expect(row(task)).toHaveCount(0)
  await page.getByRole('button', { name: 'Удалённые', exact: true }).click()
  await openTask(task)
  await expect(note()).toHaveAttribute('contenteditable', 'false')
  await expect(note().locator('mark')).toHaveText('контраст')
  await expect(section().getByText('Сохранено')).toHaveCount(0)
  await details().getByRole('button', { name: 'Восстановить' }).click()
  await expect(note()).toHaveAttribute('contenteditable', 'true')
  await noteOf(task).toBe(written)
  await page.getByRole('button', { name: 'Сегодня', exact: true }).click()

  // A deletion on another device meets the typed text: it waits here and is saved with the
  // restoration of the task, also from its row while another task is open.
  const { taskId } = await stored(task)
  await openTask(task)
  await note().getByText('Собрать').click()
  await press('Meta+ArrowRight')
  await type('!')
  await page.evaluate(async (id) => {
    const { scope } = await window.steady.getAccountContext()
    await window.steady.deleteTask(scope, id)
  }, taskId)
  await expect(section().getByText('Задача удалена на другом устройстве.')).toBeVisible()
  await expect(note()).toContainText('экрана!')
  // Deleted later, it is the one open in «Удалённые».
  const deletedLater = 'Открыта в удалённых'
  await quickAdd(deletedLater)
  await openTask(deletedLater)
  await details().getByRole('button', { name: 'Удалить задачу' }).click()
  await page.getByRole('button', { name: 'Удалённые', exact: true }).click()
  await expect(titleOfDetails()).toHaveValue(deletedLater)
  await page.getByRole('button', { name: 'Восстановить: ' + task }).click()
  await expect(row(task)).toHaveCount(0)
  await expect(titleOfDetails()).toHaveValue(deletedLater)
  await noteOf(task).toBe(written.replace('экрана', 'экрана!'))
  await page.getByRole('button', { name: 'Сегодня', exact: true }).click()

  // The note of «Новая задача»: Enter adds a line, and the draft keeps it until the task is created.
  await press('Meta+n')
  await form().getByRole('textbox', { name: 'Название' }).fill('Позвонить в банк')
  await note().click()
  await type('Уточнить лимит')
  await press('Alt+Shift+ArrowLeft')
  await press('Meta+Shift+h')
  await press('ArrowRight')
  await press('Enter')
  await type('до пятницы')
  await saved()
  await expect(form()).toBeVisible()
  await app.close()
  await open()
  await press('Meta+n')
  await expect(note().locator('mark')).toHaveText('лимит')
  await expect(note()).toContainText('до пятницы')
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  await expect(titleOfDetails()).toHaveValue('Позвонить в банк')
  await expect(note().locator('mark')).toHaveText('лимит')
  await noteOf('Позвонить в банк').toBe('Уточнить ==лимит==\nдо пятницы')
  await press('Meta+n')
  await expect(form().getByRole('textbox', { name: 'Название' })).toHaveValue('')
  await expect(note()).toHaveText('')
  console.log('Packaged Steady.app verified the note of a guest task.')
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-task-note-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
