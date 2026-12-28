// The motion of the window as it is: the details that close and open beside the list, what stands once
// everything has arrived, and that nothing of a task is seen after its list was left (#280, #281). The
// other scenarios ask for less motion. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { newTitle, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-motion-'))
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
  app = await openPackagedApp(scratch, env, { moves: true })
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1280, height: 820 })
  await expect(page.getByRole('heading', { level: 1 })).not.toBeEmpty()
}

const sidebar = () => page.getByRole('complementary', { name: 'Списки и проекты' })
const link = (name) => sidebar().getByRole('button', { name, exact: true })
const rail = (name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
const heading = () => page.getByRole('heading', { level: 1 })
const main = () => page.getByRole('main')
const row = (title) => main().getByRole('button', { name: title, exact: true })
const check = (title) => main().getByRole('checkbox', { name: 'Выполнено: ' + title })
const line = () => page.getByRole('textbox', { name: 'Новая задача' })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const titleField = () => details().getByRole('textbox', { name: 'Название задачи' })
const note = () => details().getByRole('textbox', { name: 'Заметка' })
const close = () => details().getByRole('button', { name: 'Закрыть панель' })
const period = (name) => main().getByRole('radio', { name, exact: true })

async function quickAdd(title) {
  await line().fill(title)
  await line().press('Enter')
  await expect(row(title)).toBeVisible()
}

/** Notes the styles that move from now on; `moved` gives them with where the sheet began. */
const watchMotion = () =>
  page.evaluate(() => {
    window.moved = []
    window.noteMotion ??= document.addEventListener(
      'transitionrun',
      ({ target, propertyName }) => {
        const name = target.classList?.[0]
        if (['fold', 'workspace', 'inspector-sheet'].includes(name))
          window.moved.push(`${name} ${propertyName}`)
      },
      true,
    )
  })
const moved = () => page.evaluate(() => [...new Set(window.moved)].sort())

/** Presses what is on its way, where the mouse of a check would wait for it to stand. */
async function pressMoving(target) {
  await target.dispatchEvent('pointerdown')
  await target.dispatchEvent('click')
}
/** Waits until nothing moves and nothing is left of what has moved. */
async function settled() {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.getAnimations().length +
          document.querySelectorAll('[data-copy], .swap-cover, [data-leaving], [data-coming]')
            .length,
      ),
    )
    .toBe(0)
}
/** The right end of the list and of the details once they stand. */
async function edges() {
  await settled()
  const [list, sheet] = await Promise.all([main().boundingBox(), details().count()])
  const box = sheet === 0 ? null : await details().boundingBox()
  return { list: Math.round(list.x + list.width), details: box && Math.round(box.x + box.width) }
}
const closed = { list: 1280, details: null }
const opened = { list: 1280 - Math.round(1280 * 0.27), details: 1280 }

/** Notes every title the details show from now on; `titlesSeen` gives them. */
const watchTitles = () =>
  page.evaluate(() => {
    const seen = new Set()
    const note = () => {
      const title = document.querySelector('[data-inspector] h2')?.textContent
      if (title) seen.add(title)
    }
    window.titlesSeen?.observer.disconnect()
    const observer = new MutationObserver(note)
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
    window.titlesSeen = { seen, observer }
  })
const titlesSeen = () => page.evaluate(() => [...window.titlesSeen.seen])

try {
  await open()
  await expect(details()).toHaveCount(0)
  await quickAdd('Позвонить врачу')
  await watchMotion()
  for (const title of ['Купить билеты', 'Собрать отчёт']) await quickAdd(title)
  // The rows make room for a new one, typed as it is.
  await expect.poll(moved).toEqual(['fold grid-template-rows', 'fold opacity'])
  await expect(titleField()).toHaveValue('Собрать отчёт')
  expect(await edges()).toEqual(opened)

  // × closes the details, the list takes their place, and the focus returns to the row.
  await close().click()
  await expect(details()).toHaveCount(0)
  await expect(row('Собрать отчёт')).toBeFocused()
  expect(await edges()).toEqual(closed)
  await expect(main().locator('[aria-current]')).toHaveCount(0)
  // They stay closed in another list, with a new task, after a new form and after a restart.
  await link('Завтра').click()
  await quickAdd('Подарок')
  await expect(details()).toHaveCount(0)
  await link('Сегодня').click()
  await expect(row('Купить билеты')).toBeVisible()
  await main().getByRole('button', { name: 'Новая задача' }).click()
  await expect(form().getByRole('textbox', { name: 'Название' })).toBeFocused()
  await settled()
  await page.keyboard.type('Полить цветы')
  await page.keyboard.press('Enter')
  await expect(form()).toHaveCount(0)
  await expect(row('Полить цветы')).toBeVisible()
  expect(await edges()).toEqual(closed)
  await app.close()
  await open()
  await expect(row('Купить билеты')).toBeVisible()
  expect(await edges()).toEqual(closed)

  // A click slides them in, Escape closes them from their fields and from the list, Enter opens them at once.
  await watchMotion()
  await row('Купить билеты').click()
  await expect(titleField()).toHaveValue('Купить билеты')
  expect(await edges()).toEqual(opened)
  await expect.poll(moved).toEqual(['inspector-sheet translate', 'workspace margin-right'])
  await page.keyboard.press('Escape')
  await expect(details()).toHaveCount(0)
  await expect(row('Купить билеты')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(titleField()).toHaveValue('Купить билеты')
  expect(await details().evaluate((aside) => Math.round(aside.getBoundingClientRect().right))).toBe(
    1280,
  )
  await row('Купить билеты').focus()
  await page.keyboard.press('Escape')
  await expect(details()).toHaveCount(0)

  // What is typed is saved as they close; a title that is not valid keeps them open.
  await row('Купить билеты').click()
  await titleField().fill('Купить билеты домой')
  await close().click()
  await expect(details()).toHaveCount(0)
  await row('Купить билеты домой').click()
  await note().click()
  await page.keyboard.type('У окна')
  await close().click()
  await expect(details()).toHaveCount(0)
  await row('Купить билеты домой').click()
  await expect(note()).toHaveText('У окна')
  // The bar of a mouse takes room, and the error that comes under the press makes one appear: × stays there.
  await page.evaluate(() => {
    const bars = new CSSStyleSheet()
    bars.replaceSync('::-webkit-scrollbar { width: 15px }')
    document.adoptedStyleSheets = [bars]
  })
  const overflows = () => details().evaluate((aside) => aside.scrollHeight > aside.clientHeight)
  await titleField().fill(' ')
  expect(await overflows()).toBe(false)
  await close().click()
  await expect(details().getByRole('alert')).toHaveText('Введите название задачи.')
  await expect(titleField()).toBeFocused()
  expect(await overflows()).toBe(true)
  await page.evaluate(() => (document.adoptedStyleSheets = []))
  // Escape gives the edit up first.
  await page.keyboard.press('Escape')
  await expect(titleField()).toHaveValue('Купить билеты домой')
  await page.keyboard.press('Escape')
  await expect(details()).toHaveCount(0)

  // Escape leaves the note too, and the note stays: with its text selected only at the second press.
  await row('Купить билеты домой').click()
  await note().click()
  await page.keyboard.press('Meta+a')
  await page.keyboard.press('Escape')
  await expect(note()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(details()).toHaveCount(0)
  await expect(row('Купить билеты домой')).toBeFocused()
  // From the list Escape closes them and leaves the focus where it is.
  await row('Купить билеты домой').click()
  await check('Позвонить врачу').focus()
  await page.keyboard.press('Escape')
  await expect(details()).toHaveCount(0)
  await expect(check('Позвонить врачу')).toBeFocused()
  // A note that could not be written keeps them open with the reason.
  await row('Купить билеты домой').click()
  await whileLocked(guestFile, async () => {
    await note().click()
    await page.keyboard.type('!')
    await close().click()
    await expect(details().getByRole('alert')).toHaveText('Не сохранено', { timeout: 15_000 })
    await expect(note()).toBeFocused()
    await expect(close()).toBeVisible()
  })
  await close().click()
  await expect(details()).toHaveCount(0)
  // Closed there, they open in place of the list of a narrow window with a new task.
  await page.setViewportSize({ width: 900, height: 820 })
  await page.keyboard.press('Meta+n')
  await newTitle(page).fill('Забрать посылку')
  await page.keyboard.press('Enter')
  await expect(titleField()).toHaveValue('Забрать посылку')
  await expect(details().getByRole('button', { name: /^Расписание: / })).toBeFocused()
  await details().getByRole('button', { name: 'Назад' }).click()
  await expect(row('Забрать посылку')).toBeFocused()
  await page.setViewportSize({ width: 1280, height: 820 })
  await expect(details()).toBeVisible()
  await close().click()

  // Quick changes of mind go on from where the sheet is and end where the last one leads.
  await settled()
  await row('Позвонить врачу').click()
  for (let count = 0; count < 3; count += 1) {
    await pressMoving(close())
    await pressMoving(row('Собрать отчёт'))
  }
  await expect(titleField()).toHaveValue('Собрать отчёт')
  expect(await edges()).toEqual(opened)

  // What is left of a page as another one opens does not take the choice of its period.
  for (const name of ['Второй', 'Пустой']) {
    await sidebar().getByRole('button', { name: 'Новый проект' }).click()
    await sidebar().getByRole('textbox', { name: 'Название нового проекта' }).fill(name)
    await page.keyboard.press('Enter')
    await expect(link(name)).toBeVisible()
  }
  await link('Второй').click()
  await expect(period('Все')).toBeChecked()
  await settled()
  const checked = await link('Пустой').evaluate(async (target) => {
    const counts = []
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    target.click()
    for (let frame = 0; frame < 12; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      counts.push(document.querySelectorAll('main [role=radiogroup] :checked').length)
    }
    return counts
  })
  expect(checked).toEqual(checked.map(() => 1))

  // #280: an empty project shows nothing of the task before, whatever its period, nor do quick lists.
  await expect(heading()).toHaveText('Пустой')
  await expect(details()).toHaveCount(0)
  await watchTitles()
  for (const name of ['Сегодня', 'Завтра', 'Все']) {
    await period(name).click()
    await expect(period(name)).toBeChecked()
    await settled()
  }
  expect(await titlesSeen()).toEqual([])
  for (const name of ['Завтра', 'Пустой', 'Завтра', 'Пустой', 'Завтра']) await link(name).click()
  await expect(titleField()).toHaveValue('Подарок')
  await link('Пустой').click()
  await rail('Календарь').click()
  await rail('Задачи').click()
  await expect(heading()).toHaveText('Пустой')
  await settled()
  expect(await titlesSeen()).toEqual(['Подарок'])

  // A done task leaves its list and comes back by its mark, and the rows close over it.
  await link('Все задачи').click()
  await settled()
  const height = () =>
    main()
      .locator('.task-list')
      .evaluate((list) => list.offsetHeight)
  const before = await height()
  await check('Позвонить врачу').click()
  await expect(check('Позвонить врачу')).toHaveCount(0)
  await settled()
  expect(before - (await height())).toBe(46)
  await link('Выполненные').click()
  await check('Позвонить врачу').click()
  await expect(check('Позвонить врачу')).toHaveCount(0)
  await link('Все задачи').click()
  await expect(row('Позвонить врачу')).toBeVisible()
  await settled()
  expect(await height()).toBe(before)

  // The other modules, a menu and the session come to rest as well.
  await main().getByRole('button', { name: 'Инструменты времени: Подарок' }).click()
  await page.getByRole('menuitem', { name: 'Секундомер' }).click()
  const shelf = page.getByRole('region', { name: 'Активная сессия фокуса' })
  await expect(shelf).toBeVisible()
  for (const name of ['Отчёт', 'Фокус', 'Календарь']) {
    await rail(name).click()
    await settled()
    await expect(rail(name)).toHaveAttribute('aria-current', 'page')
  }
  await expect(details()).toHaveCount(0)
  await main().locator('.month-task').first().click()
  expect(await edges()).toEqual(opened)
  await close().click()
  expect(await edges()).toEqual(closed)
  await shelf.getByRole('button', { name: 'Стоп' }).click()
  await expect(shelf).toHaveCount(0)
  await settled()

  // Less motion: the details go without anything sliding away.
  await rail('Задачи').click()
  await settled()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => {
    window.copies = 0
    new MutationObserver(() => {
      window.copies += document.querySelectorAll('[data-copy]').length
    }).observe(document.body, { subtree: true, childList: true })
  })
  await close().click()
  await expect(details()).toHaveCount(0)
  expect(await page.evaluate(() => window.copies)).toBe(0)
  expect(await edges()).toEqual(closed)
  console.log(
    'Packaged Steady.app: the details closed, stayed closed and opened again with nothing typed lost, no list showed a task of the one before, and everything that moved came to rest',
  )
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-motion-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
