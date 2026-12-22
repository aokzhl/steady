import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fitsWidth, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

import { expect } from '@playwright/test'

async function expectUnavailableTools(window) {
  const menu = window.getByRole('menu')
  await expect(menu).toBeVisible()
  for (const tool of ['Помодоро', 'Настроить помодоро…', 'Секундомер']) {
    const item = menu.getByRole('menuitem', { name: tool, exact: true })
    await expect(item).toBeDisabled()
    await expect(item).toHaveAccessibleDescription('Появится позже')
  }
}

/** The guest's tasks of Today as the window lists them, with the moments of their marks. */
function listedTasks(window) {
  return window.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-')
    return new Promise((resolve) => {
      const stop = window.steady.watchTaskList(scope, 'today', day, (tasks) => {
        stop()
        resolve(tasks)
      })
    })
  })
}

const scratch = await mkdtemp(join(tmpdir(), 'steady-desktop-smoke-'))
const profile = join(scratch, 'profile')
let services
let app

try {
  // A profile of the version with the demo task: its file goes away with its value.
  await mkdir(profile)
  const demo = new DatabaseSync(join(profile, 'demo-task.sqlite'))
  demo.exec(`CREATE TABLE demo_task (owner TEXT PRIMARY KEY, time TEXT NOT NULL,
    completed INTEGER NOT NULL); INSERT INTO demo_task VALUES ('guest', '18:30', 1)`)
  demo.close()

  services = await unavailableServices()
  const env = {
    ...process.env,
    STEADY_SSO_ORIGIN: services.origin,
    STEADY_FOCUS_ORIGIN: services.origin,
    STEADY_SYNC_ORIGIN: services.origin,
  }
  app = await openPackagedApp(scratch, env)
  let { window } = app
  expect(await window.evaluate(() => typeof window.require)).toBe('undefined')

  // The first run opens Today of an empty storage: no demo task, and its file is gone.
  const empty = window.getByRole('heading', { name: 'Задач пока нет' })
  await expect(window.getByRole('heading', { level: 1 })).toHaveText('Сегодня')
  await expect(empty).toBeVisible()
  await expect(window.getByText('Добавьте первую задачу в строке выше')).toBeVisible()
  await expect(window.getByRole('checkbox')).toHaveCount(0)
  expect(existsSync(join(profile, 'demo-task.sqlite'))).toBe(false)
  const guestFile = join(profile, 'guest', 'tasks.sqlite')
  expect(existsSync(guestFile)).toBe(true)
  // «Выполненные» adds no tasks, so it has no quick add, and names its own empty state.
  await window.setViewportSize({ width: 1280, height: 820 })
  const choose = window.getByRole('heading', { name: 'Выберите задачу' })
  await expect(choose).toBeVisible()
  await window.getByRole('button', { name: 'Выполненные', exact: true }).press('Enter')
  await expect(window.getByRole('heading', { name: 'Нет выполненных задач' })).toBeVisible()
  await expect(window.getByLabel('Новая задача')).toHaveCount(0)
  await window.getByRole('button', { name: 'Сегодня', exact: true }).press('Enter')
  await expect(empty).toBeVisible()

  // A failed write keeps the typed title, and Enter again adds the task.
  const task = 'Подготовить план на день'
  const other = 'Позвонить врачу'
  const quickAdd = window.getByLabel('Новая задача')
  await quickAdd.fill(task)
  await whileLocked(guestFile, async () => {
    await quickAdd.press('Enter')
    await expect(window.getByRole('alert')).toHaveText(
      'Не удалось создать задачу. Повторите попытку.',
    )
    await expect(quickAdd).toHaveValue(task)
  })
  await quickAdd.press('Enter')
  await expect(quickAdd).toHaveValue('')
  await expect(window.getByRole('alert')).toHaveCount(0)
  await expect(window.getByRole('checkbox')).toHaveCount(1)
  await quickAdd.fill(other)
  await quickAdd.press('Enter')
  await expect(quickAdd).toHaveValue('')
  await expect(empty).toBeHidden()
  await expect(choose).toBeHidden()
  // The guest has nothing to send.
  expect(await window.evaluate(() => window.steady.readUnsentTaskChanges())).toBe(0)

  const title = window.getByRole('button', { name: task, exact: true })
  const completed = window.getByRole('checkbox', { name: 'Выполнено: ' + task })
  const details = window.getByRole('complementary', { name: 'Детали задачи' })
  const chip = window.getByRole('button', { name: /^Расписание: / })
  const time = window.getByLabel('Плановое время')
  // «Время» of «Расписание» opens its options; the day in the grid has the focus at first.
  const openTime = async () => {
    await expect(window.locator('[role=gridcell] [tabindex="0"]')).toBeFocused()
    await window.getByRole('button', { name: /^Время/ }).press('Enter')
  }
  const done = window.getByRole('button', { name: 'Готово' })
  // A guest task has no delivery note.
  await expect(title).toHaveAccessibleDescription('Сегодня')
  await expect(window.locator('[data-delivery]')).toHaveCount(0)
  // A wide window always shows the details of the selected task beside the list. The window
  // opens at 1280×820, but a smaller screen (as on CI runners) can make it narrower.
  await window.setViewportSize({ width: 1280, height: 820 })
  await expect(details).toBeVisible()
  // The task just added is selected.
  await expect(details.getByRole('heading', { name: other })).toBeVisible()
  await title.click()
  await expect(details.getByRole('heading', { name: task })).toBeVisible()
  // The selected task stays: another one that comes before it now, as from another device, does not
  // take its place.
  const { id: otherId } = (await listedTasks(window)).find((listed) => listed.title === other)
  const otherDay = (await listedTasks(window))[0].scheduledOn
  const setOtherTime = (minutes) =>
    window.evaluate(
      async ([id, day, plannedTime]) => {
        const { scope } = await window.steady.getAccountContext()
        await window.steady.setTaskSchedule(scope, id, { day, plannedTime })
      },
      [otherId, otherDay, minutes],
    )
  const titles = window.getByRole('region', { name: 'Задачи на сегодня' }).locator('.task-title')
  await setOtherTime(8 * 60)
  await expect(titles).toHaveText([other, task])
  await expect(details.getByRole('heading', { name: task })).toBeVisible()
  await setOtherTime(null)
  await expect(titles).toHaveText([task, other])
  await completed.press('Space')
  await expect(completed).toBeChecked()

  // The details open with the focus on the schedule chip.
  await title.press('Enter')
  await expect(chip).toBeFocused()
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня')
  await chip.press('Enter')
  await openTime()
  await time.fill('09:00')
  // A failed save keeps the typed time in «Расписание».
  await whileLocked(guestFile, async () => {
    await done.press('Enter')
    await expect(window.getByRole('alert')).toHaveText(
      'Не удалось сохранить задачу. Повторите попытку.',
    )
    await expect(time).toHaveValue('09:00')
  })
  await done.press('Enter')
  await expect(time).toBeHidden()
  await expect(chip).toBeFocused()
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня · 09:00')
  await chip.press('Enter')
  await openTime()
  await time.press('ArrowUp')
  const changedTime = await time.inputValue()
  expect(changedTime).not.toBe('09:00')
  await done.press('Enter')
  await expect(time).toBeHidden()
  await expect(chip).toBeFocused()
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня · ' + changedTime)
  await chip.press('Escape')
  await expect(title).toBeFocused()
  await expect(details).toBeVisible()
  await expect(title).toHaveAccessibleDescription('Сегодня, ' + changedTime)

  // «Выполнить» in the details marks and unmarks the task together with its checkbox.
  await expect(completed).toBeChecked()
  await title.press('Enter')
  const unmark = details.getByRole('button', { name: 'Выполнено', exact: true })
  await unmark.press('Enter')
  await expect(completed).not.toBeChecked()
  const mark = details.getByRole('button', { name: 'Выполнить', exact: true })
  await mark.press('Enter')
  await expect(completed).toBeChecked()
  await expect(unmark).toBeVisible()

  // Escape and «Отмена» leave «Расписание» without a change.
  for (const close of [
    () => time.press('Escape'),
    () => window.getByRole('button', { name: 'Отмена', exact: true }).press('Enter'),
  ]) {
    await chip.press('Enter')
    await openTime()
    await time.press('ArrowUp')
    await close()
    await expect(time).toBeHidden()
    await expect(chip).toBeFocused()
    await expect(chip).toHaveAccessibleName('Расписание: Сегодня · ' + changedTime)
  }

  // Focus sessions come later: both menus show their tools as unavailable.
  const focus = details.getByRole('button', { name: 'Фокус', exact: true })
  await focus.press('Enter')
  await expectUnavailableTools(window)
  await window.keyboard.press('Escape')
  await expect(details).toBeVisible()
  // The menu hands focus back to its button once closed; the next Escape returns to the row.
  await expect(focus).toBeFocused()
  await window.keyboard.press('Escape')
  await expect(title).toBeFocused()
  // A completed task has no ▶ in its row, as in the design.
  await expect(window.getByRole('button', { name: 'Инструменты времени: ' + task })).toHaveCount(0)
  await window.getByRole('button', { name: 'Инструменты времени: ' + other }).press('Enter')
  await expectUnavailableTools(window)
  await window.keyboard.press('Escape')
  await expect(window.getByRole('menu')).toBeHidden()

  // Below 1080 px the details take the place of the list while the user works in them.
  const list = window.getByRole('region', { name: 'Задачи на сегодня' })
  await window.setViewportSize({ width: 900, height: 800 })
  await expect(details).toBeHidden()
  await title.press('Enter')
  await expect(chip).toBeFocused()
  await expect(list).toBeHidden()
  await chip.press('Escape')
  await expect(details).toBeHidden()
  await expect(title).toBeFocused()
  await title.press('Enter')
  await details.getByRole('button', { name: 'Назад' }).click()
  await expect(title).toBeFocused()
  // Choosing a list in the sidebar leaves the details for it, also the list already open.
  await title.press('Enter')
  await expect(list).toBeHidden()
  await window.getByRole('button', { name: 'Сегодня', exact: true }).press('Enter')
  await expect(details).toBeHidden()
  await expect(list).toBeVisible()
  await window.setViewportSize({ width: 1280, height: 820 })

  // The second task gets a time and loses it again with «Убрать время».
  const otherTitle = window.getByRole('button', { name: other, exact: true })
  await otherTitle.click()
  await expect(details.getByRole('heading', { name: other })).toBeVisible()
  await chip.click()
  await openTime()
  await time.fill('18:30')
  await done.click()
  await expect(time).toBeHidden()
  await expect(otherTitle).toHaveAccessibleDescription('Сегодня, 18:30')
  await chip.click()
  await openTime()
  await window.getByRole('button', { name: 'Убрать время' }).click()
  await expect(time).toHaveValue('')
  await done.click()
  await expect(time).toBeHidden()
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня')
  await expect(otherTitle).toHaveAccessibleDescription('Сегодня')

  // A restart keeps the tasks, their marks with the moments and their times.
  const before = await listedTasks(window)
  const markedAt = before.find((listed) => listed.title === task).completedAt
  expect(markedAt).toEqual(expect.any(String))
  await app.close()
  app = await openPackagedApp(scratch, env)
  window = app.window
  // The restarted window opens at the screen's size again, narrower than 1080 px on CI runners.
  await window.setViewportSize({ width: 1280, height: 820 })
  const restarted = window.getByRole('button', { name: task, exact: true })
  await expect(window.getByRole('checkbox', { name: 'Выполнено: ' + task })).toBeChecked()
  await expect(window.getByRole('checkbox', { name: 'Выполнено: ' + other })).not.toBeChecked()
  await expect(restarted).toHaveAccessibleDescription('Сегодня, ' + changedTime)
  await expect(
    window.getByRole('button', { name: other, exact: true }),
  ).toHaveAccessibleDescription('Сегодня')
  expect(await listedTasks(window)).toEqual(before)
  await restarted.press('Enter')
  await expect(window.getByRole('button', { name: /^Расписание: / })).toHaveAccessibleName(
    'Расписание: Сегодня · ' + changedTime,
  )
  await restarted.press('Escape')

  // The sidebar lists Today, Tomorrow and the next 7 days with their open tasks.
  const line = window.getByLabel('Новая задача')
  const inspector = window.getByRole('complementary', { name: 'Детали задачи' })
  const sidebar = window.getByRole('navigation', { name: 'Списки' })
  const todayLink = sidebar.getByRole('button', { name: 'Сегодня', exact: true })
  const tomorrowLink = sidebar.getByRole('button', { name: 'Завтра', exact: true })
  const weekLink = sidebar.getByRole('button', { name: 'Следующие 7 дней', exact: true })
  const heading = window.getByRole('heading', { level: 1 })
  await expect(todayLink).toHaveAttribute('aria-current', 'page')
  await expect(todayLink).toHaveAccessibleDescription('1')
  await expect(heading).toHaveText('Сегодня')
  await expect(window.getByText('Входящие · Сегодня')).toBeVisible()

  // The quick add of Tomorrow plans the task for tomorrow, and the list shows it at once.
  const gift = 'Купить подарок'
  await tomorrowLink.focus()
  await tomorrowLink.press('Enter')
  await expect(heading).toHaveText('Завтра')
  await expect(tomorrowLink).toHaveAttribute('aria-current', 'page')
  await expect(todayLink).not.toHaveAttribute('aria-current')
  // An empty list reads differently from an empty storage.
  await expect(window.getByRole('heading', { name: 'На завтра задач нет' })).toBeVisible()
  await expect(window.getByRole('heading', { name: 'Выберите задачу' })).toBeVisible()
  await expect(window.getByRole('heading', { name: 'Задач пока нет' })).toHaveCount(0)
  await expect(window.getByText('Входящие · Завтра')).toBeVisible()
  await line.fill(gift)
  await line.press('Enter')
  const tomorrowList = window.getByRole('region', { name: 'Задачи на завтра' })
  const giftTitle = tomorrowList.getByRole('button', { name: gift, exact: true })
  await expect(giftTitle).toHaveAccessibleDescription('Завтра')
  await expect(tomorrowLink).toHaveAccessibleDescription('1')
  await expect(inspector.getByRole('button', { name: /^Расписание: / })).toHaveAccessibleName(
    'Расписание: Завтра',
  )

  // The next 7 days list today's and tomorrow's tasks with the completed one; a task added there
  // has no date and opens «Входящие» selected.
  await weekLink.press('Enter')
  await expect(heading).toHaveText('Следующие 7 дней')
  const week = window.getByRole('region', { name: 'Задачи на следующие 7 дней' })
  await expect(week.getByRole('checkbox')).toHaveCount(3)
  await expect(week.getByRole('checkbox', { name: 'Выполнено: ' + task })).toBeChecked()
  await expect(window.getByText('Входящие · Без даты')).toBeVisible()
  const someday = 'Разобрать полку'
  await line.fill(someday)
  await line.press('Enter')
  await expect(heading).toHaveText('Входящие')
  await expect(inspector.getByRole('heading', { name: someday })).toBeVisible()
  const inbox = window.getByRole('region', { name: 'Входящие задачи' })
  await expect(inbox.getByRole('button', { name: someday, exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  )
  await expect(inbox.getByRole('checkbox')).toHaveCount(3)
  // A task without a date takes a time only with a day: today until another one is chosen.
  const undatedChip = inspector.getByRole('button', { name: 'Расписание: Без даты' })
  await undatedChip.click()
  await window.getByRole('button', { name: /^Время/ }).click()
  await window.getByRole('button', { name: '13:00', exact: true }).click()
  await expect(
    window.getByRole('button', { name: 'Сегодня', exact: true, pressed: true }),
  ).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(window.getByLabel('Плановое время')).toBeHidden()
  await expect(undatedChip).toBeFocused()

  // «Все задачи» groups every open task under «Входящие» and adds tasks without a date, which
  // show no day and enter no list by days.
  const allLink = sidebar.getByRole('button', { name: 'Все задачи', exact: true })
  const inboxLink = sidebar.getByRole('button', { name: 'Входящие', exact: true })
  const completedLink = window
    .getByRole('navigation', { name: 'Архив' })
    .getByRole('button', { name: 'Выполненные', exact: true })
  await expect(inboxLink).toHaveAttribute('aria-current', 'page')
  await expect(inboxLink).toHaveAccessibleDescription('3')
  await allLink.press('Enter')
  await expect(heading).toHaveText('Все задачи')
  await expect(window.getByText('Входящие · Без даты')).toBeVisible()
  const ideas = 'Записать идеи'
  await line.fill(ideas)
  await line.press('Enter')
  const all = window.getByRole('region', { name: 'Все задачи', exact: true })
  const allGroup = all.getByRole('region', { name: 'Входящие', exact: true })
  const allTitles = allGroup.locator('.task-title')
  await expect(allTitles).toHaveText([other, gift, someday, ideas])
  await expect(allGroup.locator('.group-heading small')).toHaveText('открытых: 4')
  await expect(heading).toHaveText('Все задачи')
  await expect(
    allGroup.getByRole('button', { name: ideas, exact: true }),
  ).toHaveAccessibleDescription('')
  await expect(allLink).toHaveAccessibleDescription('4')
  await expect(inboxLink).toHaveAccessibleDescription('4')
  await expect(todayLink).toHaveAccessibleDescription('1')
  await expect(tomorrowLink).toHaveAccessibleDescription('1')
  await expect(weekLink).toHaveAccessibleDescription('2')

  // A marked task goes to «Выполненные», the last marked first; the keyboard goes on from where
  // its row was, also after its details were open.
  const somedayMark = window.getByRole('checkbox', { name: 'Выполнено: ' + someday })
  await allGroup.getByRole('button', { name: someday, exact: true }).press('Enter')
  await expect(undatedChip).toBeFocused()
  await somedayMark.press('Space')
  await expect(allTitles).toHaveText([other, gift, ideas])
  await window.keyboard.press('Tab')
  await expect(window.getByRole('checkbox', { name: 'Выполнено: ' + ideas })).toBeFocused()
  await expect(allLink).toHaveAccessibleDescription('3')
  await completedLink.press('Enter')
  await expect(heading).toHaveText('Выполненные')
  await expect(completedLink).toHaveAttribute('aria-current', 'page')
  await expect(completedLink).toHaveAccessibleDescription('')
  await expect(line).toHaveCount(0)
  const completedList = window.getByRole('region', { name: 'Выполненные задачи' })
  const completedTitles = completedList.locator('.task-title')
  await expect(completedTitles).toHaveText([someday, task])
  // The rows show when the tasks were marked; the planned day stays in the details.
  const completedNow = /^Выполнено сегодня, ([01]\d|2[0-3]):[0-5]\d$/
  const doneSomeday = completedList.getByRole('button', { name: someday, exact: true })
  await expect(doneSomeday).toHaveAccessibleDescription(completedNow)
  await expect(
    completedList.getByRole('button', { name: task, exact: true }),
  ).toHaveAccessibleDescription(completedNow)
  await doneSomeday.click()
  await expect(undatedChip).toBeVisible()
  await expect(somedayMark).toBeChecked()

  // Unmarking there returns the task to the lists it was in.
  await somedayMark.press('Space')
  await expect(completedTitles).toHaveText([task])
  await inboxLink.press('Enter')
  const inboxTitles = inbox.locator('.task-title')
  await expect(inboxTitles).toHaveText([other, gift, someday, ideas])
  await expect(somedayMark).not.toBeChecked()

  // «Выполнить» in the details of a narrow window closes them with the task: the user is back in
  // the list, on a row.
  await window.setViewportSize({ width: 900, height: 800 })
  await inbox.getByRole('button', { name: ideas, exact: true }).press('Enter')
  await expect(inspector.getByRole('heading', { name: ideas })).toBeVisible()
  await expect(inbox).toBeHidden()
  await inspector.getByRole('button', { name: 'Выполнить', exact: true }).press('Enter')
  await expect(inspector).toBeHidden()
  await expect(inboxTitles).toHaveText([other, gift, someday])
  await expect(inbox.getByRole('button', { name: other, exact: true })).toBeFocused()
  await window.setViewportSize({ width: 1280, height: 820 })
  await completedLink.press('Enter')
  await expect(completedTitles).toHaveText([ideas, task])

  // A long title wraps inside its row, the details and the sidebar stay in place.
  const long = 'Очень длинное название задачи '.repeat(12).trim()
  await todayLink.press('Enter')
  await line.fill(long)
  await line.press('Enter')
  const todayList = window.getByRole('region', { name: 'Задачи на сегодня' })
  await expect(todayList.getByRole('button', { name: long, exact: true })).toBeVisible()
  expect(await fitsWidth(todayList)).toBe(true)
  const longMark = window.getByRole('checkbox', { name: 'Выполнено: ' + long })
  await allLink.press('Enter')
  await expect(all.getByRole('button', { name: long, exact: true })).toBeVisible()
  expect(await fitsWidth(all)).toBe(true)
  await longMark.press('Space')
  await expect(longMark).toHaveCount(0)
  await completedLink.press('Enter')
  await expect(completedTitles).toHaveText([long, ideas, task])
  expect(await fitsWidth(completedList)).toBe(true)
  await longMark.press('Space')
  await expect(longMark).toHaveCount(0)
  await todayLink.press('Enter')
  await expect(todayList.getByRole('button', { name: long, exact: true })).toBeVisible()
  expect(await fitsWidth(window.getByRole('complementary', { name: 'Списки и проекты' }))).toBe(
    true,
  )

  // The hidden sidebar comes back with the toggle; meanwhile «Списки и проекты» chooses the list.
  const hide = window.getByRole('button', { name: 'Скрыть боковую панель' })
  const lists = window.getByRole('button', { name: /^Списки и проекты: / })
  await expect(lists).toBeHidden()
  await hide.press('Enter')
  await expect(sidebar).toBeHidden()
  const show = window.getByRole('button', { name: 'Показать боковую панель' })
  await expect(show).toBeFocused()
  await expect(lists).toHaveAccessibleName('Списки и проекты: Сегодня')
  await lists.press('Enter')
  const menu = window.getByRole('menu')
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Все задачи',
    'Сегодня',
    'Завтра',
    'Следующие 7 дней',
    'Входящие',
    'Выполненные',
    'Удалённые',
  ])
  await menu.getByRole('menuitem', { name: 'Завтра' }).press('Enter')
  await expect(menu).toBeHidden()
  await expect(heading).toHaveText('Завтра')
  await expect(lists).toBeFocused()
  await show.press('Enter')
  await expect(sidebar).toBeVisible()
  await expect(lists).toBeHidden()

  // Below 780 px the sidebar and its toggle give way to the lists menu.
  await window.setViewportSize({ width: 700, height: 800 })
  await expect(sidebar).toBeHidden()
  await expect(hide).toBeHidden()
  // The details opened before take the place of the list until the user leaves them.
  if (await inspector.isVisible()) await inspector.getByRole('button', { name: 'Назад' }).click()
  await lists.click()
  await window.getByRole('menuitem', { name: 'Сегодня' }).click()
  await expect(heading).toHaveText('Сегодня')
  await window.setViewportSize({ width: 1280, height: 820 })

  // After midnight yesterday's open task is overdue in Today and stays there until it is marked;
  // tomorrow's task is today's. The window keeps running on a clock moved past midnight.
  await window.clock.install()
  await window.reload()
  await expect(heading).toHaveText('Сегодня')
  const caption = await window.locator('.workspace-heading .meta-line').textContent()
  await todayList.getByRole('button', { name: other, exact: true }).press('Enter')
  await inspector.getByRole('button', { name: /^Расписание: / }).press('Enter')
  const typedTime = window.getByLabel('Плановое время')
  await window.getByRole('button', { name: /^Время/ }).press('Enter')
  await typedTime.fill('07:45')
  const chosen = window.getByRole('dialog', { name: 'Расписание' })
  await chosen.getByRole('button', { name: 'Завтра', exact: true }).click()
  const chosenDay = await chosen.getByRole('textbox', { name: 'Дата вручную' }).inputValue()
  await typedTime.focus()
  const untilMidnight = await window.evaluate(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime()
  })
  await window.clock.fastForward(untilMidnight + 1000)
  await expect(window.locator('.workspace-heading .meta-line')).not.toHaveText(caption)
  const overdue = todayList.getByRole('region', { name: 'Просроченные', exact: true })
  const late = overdue.getByRole('button', { name: other, exact: true })
  await expect(late).toBeVisible()
  // «Расписание» stays open with the typed time and the chosen day, which is today now.
  await expect(typedTime).toBeFocused()
  await expect(typedTime).toHaveValue('07:45')
  await expect(chosen.getByRole('textbox', { name: 'Дата вручную' })).toHaveValue(chosenDay)
  await expect(chosen.getByRole('button', { name: 'Сегодня', pressed: true })).toBeVisible()
  await typedTime.press('Escape')
  await expect(typedTime).toBeHidden()
  await expect(late.locator('[data-overdue]')).toBeVisible()
  await expect(late).not.toHaveAccessibleDescription(/Сегодня/)
  await expect(overdue.getByRole('button', { name: long, exact: true })).toBeVisible()
  // A task without a date is never overdue.
  await expect(todayList.getByRole('button', { name: someday, exact: true })).toHaveCount(0)
  // The completed task of yesterday leaves Today; tomorrow's task is in its project group.
  await expect(todayList.getByRole('button', { name: task, exact: true })).toHaveCount(0)
  const dayGroup = todayList.getByRole('region', { name: 'Входящие', exact: true })
  await expect(
    dayGroup.getByRole('button', { name: gift, exact: true }),
  ).toHaveAccessibleDescription('Сегодня')
  await expect(todayLink).toHaveAccessibleDescription('3')
  // Today restored on the next day shows that day, not the one it was left on.
  const nextCaption = await window.locator('.workspace-heading .meta-line').textContent()
  await window.reload()
  await expect(heading).toHaveText('Сегодня')
  await expect(window.locator('.workspace-heading .meta-line')).toHaveText(nextCaption)
  await expect(late).toBeVisible()
  await window.getByRole('checkbox', { name: 'Выполнено: ' + other }).press('Space')
  await expect(late).toHaveCount(0)
  await expect(todayLink).toHaveAccessibleDescription('2')

  // «Следующие 7 дней» fits the sidebar whole beside a count of two digits, also in a narrower
  // window.
  await window.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-')
    for (let count = 1; count <= 12; count += 1)
      await window.steady.createTask(scope, { title: 'Дело ' + count, day })
  })
  await expect(weekLink).toHaveAccessibleDescription('13')
  const weekName = weekLink.getByText('Следующие 7 дней')
  expect(await fitsWidth(weekName)).toBe(true)
  await window.setViewportSize({ width: 900, height: 800 })
  expect(await fitsWidth(weekName)).toBe(true)
  await window.setViewportSize({ width: 1280, height: 820 })

  // A restart returns to the list, the selected task with its details and the hidden sidebar.
  await allLink.press('Enter')
  await all.getByRole('button', { name: someday, exact: true }).click()
  await expect(inspector.getByRole('heading', { name: someday })).toBeVisible()
  await hide.press('Enter')
  await expect(show).toBeVisible()
  const reopen = async () => {
    await app.close()
    app = await openPackagedApp(scratch, env)
    await app.window.setViewportSize({ width: 1280, height: 820 })
    const page = app.window
    return {
      page,
      line: page.getByLabel('Новая задача'),
      heading: page.getByRole('heading', { level: 1 }),
      sidebar: page.getByRole('navigation', { name: 'Списки' }),
      details: page.getByRole('complementary', { name: 'Детали задачи' }),
      all: page.getByRole('region', { name: 'Все задачи', exact: true }),
    }
  }
  let next = await reopen()
  await expect(next.heading).toHaveText('Все задачи')
  await expect(next.details.getByRole('heading', { name: someday })).toBeVisible()
  await expect(next.all.getByRole('button', { name: someday, exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  )
  await expect(next.page.getByRole('button', { name: 'Показать боковую панель' })).toBeVisible()
  await expect(next.sidebar).toHaveCount(0)

  // The selected task was completed elsewhere: its list opens on the first one.
  const somedayId = await next.page.evaluate(async (title) => {
    const { scope } = await window.steady.getAccountContext()
    const listed = await new Promise((resolve) => {
      const stop = window.steady.watchTaskList(scope, 'all', '2026-01-01', (tasks) => {
        stop()
        resolve(tasks)
      })
    })
    const { id } = listed.find((task) => task.title === title)
    await window.steady.setTaskCompleted(scope, id, true)
    return id
  }, someday)
  await expect(next.all.getByRole('button', { name: someday, exact: true })).toHaveCount(0)
  next = await reopen()
  await expect(next.heading).toHaveText('Все задачи')
  await expect(next.all.getByRole('button').first()).toHaveAttribute('aria-current', 'true')

  // That one is selected from now on: neither the task selected before, unmarked elsewhere, nor a
  // new one of an earlier day takes its place, also after a restart.
  const shown = await next.all.locator('.task-title').first().textContent()
  const early = 'Дело с прошлого года'
  await next.page.evaluate(
    async ([id, title]) => {
      const { scope } = await window.steady.getAccountContext()
      await window.steady.setTaskCompleted(scope, id, false)
      await window.steady.createTask(scope, { title, day: '2020-01-01' })
    },
    [somedayId, early],
  )
  await expect(next.all.locator('.task-title').first()).toHaveText(early)
  await expect(next.all.getByRole('button', { name: someday, exact: true })).toBeVisible()
  await expect(next.details.getByRole('heading', { name: shown })).toBeVisible()
  next = await reopen()
  await expect(next.all.locator('.task-title').first()).toHaveText(early)
  await expect(next.details.getByRole('heading', { name: shown })).toBeVisible()

  // A file that cannot be opened reads differently from an empty one and keeps what was typed.
  // «Повторить» opens it at the place the user left once the file is free.
  await next.page.getByRole('button', { name: 'Показать боковую панель' }).press('Enter')
  await next.sidebar.getByRole('button', { name: 'Завтра', exact: true }).press('Enter')
  await expect(next.heading).toHaveText('Завтра')
  await expect(next.details.getByRole('heading', { name: gift })).toBeVisible()
  const place = () =>
    next.page.evaluate(async () => {
      const { scope } = await window.steady.getAccountContext()
      return window.steady.readViewState(scope)
    })
  const left = await place()
  expect(left.list).toBe('tomorrow')
  await app.close()
  await whileLocked(guestFile, async () => {
    next = await reopen()
    const failure = next.page.getByRole('alert')
    await expect(failure).toHaveText('Не удалось открыть задачи')
    await expect(next.page.getByRole('heading', { name: 'Задач пока нет' })).toHaveCount(0)
    await expect(next.page.getByRole('heading', { name: 'Выберите задачу' })).toHaveCount(0)
    const retry = next.page.getByRole('button', { name: 'Повторить' })
    await retry.press('Enter')
    // The second opening fails as well before the lock is gone.
    await expect(
      next.page.evaluate(async () => {
        const { scope } = await window.steady.getAccountContext()
        return window.steady.readViewState(scope)
      }),
    ).rejects.toThrow('database is locked')
    await expect(retry).toBeEnabled()
    await expect(retry).toBeFocused()
    await expect(failure).toHaveText('Не удалось открыть задачи')
    // What the user changes meanwhile stays after the place is restored.
    await next.page.getByRole('button', { name: 'Скрыть боковую панель' }).press('Enter')
    await expect(next.sidebar).toHaveCount(0)
  })
  await next.page.getByRole('button', { name: 'Повторить' }).press('Enter')
  await expect(next.heading).toHaveText('Завтра')
  await expect(next.page.getByRole('button', { name: 'Повторить' })).toHaveCount(0)
  await expect(next.sidebar).toHaveCount(0)
  await expect(next.details.getByRole('heading', { name: gift })).toBeVisible()
  // Only the user's own change was saved over the place that could not be read.
  expect(await place()).toEqual({ ...left, sidebarHidden: true })
  await next.page.getByRole('button', { name: 'Показать боковую панель' }).press('Enter')
  await expect(next.sidebar).toBeVisible()

  // A title typed while the file cannot be opened keeps its list, whose day it gets, also over a
  // visit to «Выполненные», which has no line to type in.
  const typed = 'Дело после ошибки'
  await app.close()
  await whileLocked(guestFile, async () => {
    next = await reopen()
    await expect(next.page.getByRole('alert')).toHaveText('Не удалось открыть задачи')
    await next.line.fill(typed)
    await next.line.press('Enter')
    await expect(next.page.getByRole('alert').first()).toHaveText(
      'Не удалось создать задачу. Повторите попытку.',
    )
  })
  await next.page.getByRole('button', { name: 'Повторить' }).press('Enter')
  await expect(next.page.getByRole('button', { name: 'Повторить' })).toHaveCount(0)
  await expect(next.heading).toHaveText('Сегодня')
  await next.page.getByRole('button', { name: 'Выполненные', exact: true }).press('Enter')
  await expect(next.line).toHaveCount(0)
  await next.sidebar.getByRole('button', { name: 'Сегодня', exact: true }).press('Enter')
  await expect(next.line).toHaveValue(typed)
  await next.line.press('Enter')
  await expect(next.line).toHaveValue('')
  await expect(next.page.getByRole('alert')).toHaveCount(0)
  const dayTasks = next.page.getByRole('region', { name: 'Задачи на сегодня' })
  await expect(dayTasks.getByRole('checkbox', { name: 'Выполнено: ' + typed })).toHaveCount(1)
  console.log('Packaged Steady.app verified the guest tasks with local HTTP fixtures.')
} finally {
  await app?.close()
  services?.close()
  await rm(scratch, { recursive: true, force: true })
}

for (const smoke of [
  './task-editing-smoke.mjs',
  './task-schedule-smoke.mjs',
  './task-note-smoke.mjs',
  './task-removal-smoke.mjs',
  './auth-smoke.mjs',
])
  execFileSync(process.execPath, [fileURLToPath(new URL(smoke, import.meta.url))], {
    stdio: 'inherit',
  })
