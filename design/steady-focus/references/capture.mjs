// Captures the references that UI tickets attach: the approved variant A prototype in the light and
// dark theme.
//
//   node design/steady-focus/references/capture.mjs              # every set
//   node design/steady-focus/references/capture.mjs today        # Today on Mac, iPhone and Android
//   node design/steady-focus/references/capture.mjs mvp [id...]  # MVP screens on Mac, iPhone and Android (#137);
//                                                                 # an id is ios-tasks-all, or ios for all of iPhone
//   node design/steady-focus/references/capture.mjs assistant [id...]
//                                                                 # «Ассистент» on Mac, variant A (#329, #332, #390)
//   node design/steady-focus/references/capture.mjs assistant-ios [id...]      # the same on iPhone
//   node design/steady-focus/references/capture.mjs assistant-android [id...]  # and on Android, where it differs
//
// CAPTURE_OUT=<dir> writes the MVP and «Ассистент» shots to another folder, CAPTURE_THEMES=light takes one theme only.
//
// Needs `npm ci` in shadcn-prototype and `pnpm install` in frontend (Playwright comes from there).
// The Mac prototype is built from the current sources, because the approved steady.html has no
// light theme yet. The phone prototypes are the committed steady-ios.html and steady-android.html.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../../..')
const prototype = join(here, '../shadcn-prototype')
const { chromium } = createRequire(join(root, 'frontend/apps/desktop/package.json'))('@playwright/test')

const task = 'Подготовить первый экран лендинга'
const storagePrefix = 'steady-shadcn-a-v1:'
const [set, ...only] = process.argv.slice(2)

const build = mkdtempSync(join(tmpdir(), 'steady-prototype-'))
execFileSync('npx', ['vite', 'build', '--outDir', build, '--emptyOutDir', '--logLevel', 'error'], {
  cwd: prototype,
  stdio: 'inherit',
})
const macFile = join(build, 'index.html')

const browser = await chromium.launch()
async function capture({ file, query = '', size: [width, height], theme, scale, out, clock = false, platform, steps }) {
  mkdirSync(dirname(out), { recursive: true })
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale })
  // Sessions of the time tools run on the Playwright clock, so that their times are the same in
  // every capture: `freeze` stops it, and then only `settle` and `tick` move it.
  if (clock) await page.clock.install({ time: new Date(2026, 10, 20, 12, 0, 0) })
  let frozen = false
  await page.goto('file://' + file + query)
  await page.waitForTimeout(800)
  // The prototypes start dark; the phone settings and the Mac sources switch this attribute.
  const applyTheme = () =>
    page.evaluate((value) => {
      document.documentElement.dataset.colorTheme = value
      document.documentElement.classList.toggle('dark', value === 'dark')
    }, theme)
  await applyTheme()
  const button = (name) => page.getByRole('button', { name }).filter({ visible: true }).first()
  // On the frozen clock the closing animations end in real time and only then queue their timers.
  const settle = async () =>
    frozen ? (await page.waitForTimeout(250), await page.clock.runFor(450), await page.waitForTimeout(80)) : page.waitForTimeout(450)
  const reload = async () => (await page.reload(), await page.waitForTimeout(800), applyTheme())
  await steps({
    page,
    platform,
    settle,
    reload,
    click: async (name) => (await button(name).click(), settle()),
    side: async (name) => (
      await page.getByRole('complementary', { name: 'Списки и проекты' }).getByRole('button', { name }).click(),
      settle()
    ),
    // A control in the filter row of the workspace (#160).
    filter: async (name) => (
      await page.getByRole('toolbar', { name: 'Фильтры списка' }).getByRole('button', { name }).first().click(),
      settle()
    ),
    escape: async () => (await page.keyboard.press('Escape'), settle()),
    freeze: async () => {
      await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
      frozen = true
    },
    tick: async (ms) => (await page.clock.runFor(ms), await page.waitForTimeout(120)),
    // The Mac prototype keeps tasks, the list and the selection in localStorage; each MVP shot
    // starts from the demo data.
    resetStorage: async () => {
      await page.evaluate((prefix) => {
        for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key)
      }, storagePrefix)
      await reload()
    },
    shot: async (name = out) => {
      await applyTheme()
      await page.waitForTimeout(150)
      await page.screenshot({ path: name })
    },
  })
  await page.close()
}

const phones = {
  ios: { file: join(prototype, 'steady-ios.html'), size: [402, 874] },
  android: { file: join(prototype, 'steady-android.html'), size: [412, 915] },
}

// Today on every platform, attached since #130.
async function today(theme) {
  const out = (platform, name) => join(here, 'today', `${platform}-${theme}-${name}.png`)
  const phone = (platform) => async ({ page, click, escape, shot }) => {
    await click('Списки и проекты')
    await page.getByRole('navigation', { name: 'Списки' }).getByRole('button', { name: /^Сегодня/ }).click()
    await page.waitForTimeout(450)
    await shot(out(platform, '1-list'))
    await click('Инструменты времени: ' + task)
    await shot(out(platform, '2-tools-menu'))
    await escape()
    await click(new RegExp('^' + task))
    await shot(out(platform, '3-details'))
    await click(/^Расписание/)
    await shot(out(platform, '4-schedule'))
  }
  const mac = async ({ click, escape, shot }) => {
    await click(/^Сегодня\s*\d+$/)
    await click(new RegExp('^' + task))
    await shot(out('mac', '1-list-details'))
    await click('Инструменты времени: ' + task)
    await shot(out('mac', '2-tools-menu'))
    await escape()
    await click(/^Расписание/)
    await shot(out('mac', '3-schedule'))
  }
  const common = { theme, scale: 2, out: '' }
  for (const [platform, { file, size }] of Object.entries(phones)) await capture({ ...common, file, size, steps: phone(platform) })
  await capture({ ...common, file: macFile, size: [1440, 900], scale: 1, steps: mac })
}

// MVP screens of #137, one entry per reference id. Each shot opens a new page and starts from the
// demo data; `size` overrides the 1440×900 window on Mac, `height` the screen height of a phone.
const macShots = {
  // #148
  'tasks-today': async ({ side, click }) => {
    await side(/^Сегодня\s*\d+$/)
    await click(new RegExp('^' + task))
  },
  'tasks-tomorrow': ({ side }) => side(/^Завтра/),
  'tasks-next7': ({ side }) => side(/^Следующие 7 дней/),
  'sidebar-hidden': async ({ side, click }) => {
    await side(/^Сегодня/)
    await click('Скрыть боковую панель')
  },
  'scope-menu': async ({ side, click }) => {
    await side(/^Сегодня/)
    await click('Скрыть боковую панель')
    await click('Списки и проекты')
  },
  // #149
  // Taller than 1440×900, so that the «Входящие» group under the projects is in the reference too.
  'tasks-all': Object.assign(({ side }) => side(/^Все задачи/), { size: [1440, 1120] }),
  'tasks-inbox': ({ side }) => side(/^Входящие/),
  'tasks-done': ({ side }) => side(/^Выполненные/),
  // #150
  'empty-storage': async ({ page, reload, side }) => {
    await page.evaluate((prefix) => {
      localStorage.setItem(prefix + 'tasks', '[]')
      localStorage.setItem(prefix + 'selected', 'null')
    }, storagePrefix)
    await reload()
    await side(/^Сегодня/)
  },
  'empty-list': async ({ page, side, click }) => {
    // «Провести дизайн-ревью» is the only task for tomorrow, 21.11.2026. Deleting it empties the
    // list; a checked task would stay in «Завтра» (Q3 (#136)).
    await side(/^Завтра/)
    await click('Удалить задачу')
    await page.getByRole('status').waitFor({ state: 'detached', timeout: 10_000 })
  },
  // #151
  'priority-menu': async ({ side, click }) => {
    await side(/^Сегодня/)
    await click(new RegExp('^' + task))
    await click(/^Приоритет:/)
  },
  // Below 1080 px the details open as a panel with «← Назад».
  'narrow-details': Object.assign(
    async ({ side, click }) => {
      await side(/^Сегодня/)
      await click(new RegExp('^' + task))
    },
    { size: [900, 820] },
  ),
  // #152, #154: a draft with a title and a note whose word is highlighted, so that «Удалить
  // черновик» is active and the note shows its formatting.
  'create-form': async ({ page, side, click, settle }) => {
    await side(/^Сегодня/)
    await click('Новая задача')
    await page.getByLabel('Название', { exact: true }).fill('Позвонить в банк')
    const note = page.getByRole('textbox', { name: 'Заметка новой задачи' })
    await note.click()
    await page.keyboard.type('Уточнить лимит по карте до пятницы')
    await selectText(page, note, 'лимит по карте')
    await page.keyboard.press('Meta+Shift+KeyH')
    await page.keyboard.press('End')
    await page.waitForTimeout(800)
    await page.getByLabel('Название', { exact: true }).focus()
    await settle()
  },
  'narrow-create': Object.assign(
    async ({ side, click }) => {
      await side(/^Сегодня/)
      await click('Новая задача')
    },
    { size: [900, 820] },
  ),
  // #153: the notice stays for 5.5 s.
  'quick-add-undo': async ({ page, side }) => {
    await side(/^Сегодня/)
    await page.getByLabel('Быстро добавить задачу').fill('Позвонить в банк')
    await page.keyboard.press('Enter')
    await page.getByRole('status').waitFor()
  },
  // #154: the menu under the selected text, with the shortcut of «Выделение» under the pointer.
  'details-note': Object.assign(
    async ({ page, side, click }) => {
      await side(/^Сегодня/)
      await click(new RegExp('^' + task))
      const note = page.getByRole('textbox', { name: 'Заметка', exact: true })
      await note.click()
      await selectText(page, note, 'Бриф')
      await page.getByRole('toolbar', { name: 'Форматирование' }).getByRole('button', { name: 'Выделение' }).hover()
      await page.waitForTimeout(700)
    },
    { keepPointer: true },
  ),
  // #155
  'delete-notice': async ({ page, side, click }) => {
    await side(/^Сегодня/)
    await click(new RegExp('^' + task))
    await click('Удалить задачу')
    await page.getByRole('status').waitFor()
  },
  'trash-list-details': async ({ side, click }) => {
    await side(/^Удалённые/)
    await click(/^Перенести старую папку/)
  },
  'trash-empty': async ({ side, click }) => {
    await side(/^Удалённые/)
    await click('Восстановить: Перенести старую папку')
  },
  // #156
  'schedule-time': (actions) => scheduleTime(actions),
  'schedule-narrow': Object.assign((actions) => scheduleTime(actions), { size: [900, 820] }),
  // #157, with the week line and «Открыть в отчёте» of #188
  'project-list': ({ side }) => side(/^Студия/),
  'all-tasks-grouped': ({ side }) => side(/^Все задачи/),
  'project-picker': async ({ page, side, click, settle }) => {
    await side(/^Все задачи/)
    await click(new RegExp('^' + task))
    await page.getByRole('combobox', { name: 'Проект' }).click()
    await settle()
  },
  // Below 780 px the sidebar gives way to the «Списки и проекты» menu.
  'scope-menu-narrow': Object.assign(({ click }) => click('Списки и проекты'), { size: [700, 900] }),
  'new-project': async ({ page, side, click }) => {
    await side(/^Все задачи/)
    await click('Новый проект')
    await page.keyboard.type('Ремонт')
  },
  // #158: the colour palette of the menu is open from the keyboard; the pointer stays on «⋯», so
  // that leaving the menu does not close the palette.
  'project-menu': Object.assign(
    async ({ page, side, click, settle }) => {
      await side(/^Все задачи/)
      await click('Меню проекта Студия')
      await page.getByRole('menuitem', { name: 'Цвет' }).focus()
      await page.keyboard.press('ArrowRight')
      await settle()
    },
    { keepPointer: true },
  ),
  'project-rename': async ({ page, side, click }) => {
    await side(/^Все задачи/)
    await click('Меню проекта Студия')
    await page.getByRole('menuitem', { name: 'Переименовать' }).click()
    await page.keyboard.type('Студия дизайна')
  },
  // «Обучение» goes to the archive and opens from the expanded «Архив проектов» read-only.
  'project-archived': async ({ page, side, click }) => {
    await side(/^Все задачи/)
    await click('Меню проекта Обучение')
    await page.getByRole('menuitem', { name: 'В архив' }).click()
    await click(/^Архив проектов/)
    await side(/^Обучение/)
  },
  // #159
  'label-list': ({ side }) => side(/^дизайн/),
  'details-labels': async ({ side, click }) => {
    await side(/^Все задачи/)
    await click(new RegExp('^' + task))
  },
  'label-picker': async ({ page, side, click }) => {
    await side(/^Все задачи/)
    await click(new RegExp('^' + task))
    await click(/^Метка$/)
    await page.keyboard.type('важн')
  },
  // «чтение» is deleted, its notice is still up while the menu of «важное» is open.
  'label-menu': async ({ page, side, click }) => {
    await side(/^Все задачи/)
    await click('Меню метки чтение')
    await page.getByRole('menuitem', { name: 'Удалить' }).click()
    await page.getByRole('status').waitFor()
    await click('Меню метки важное')
  },
  // #160
  'filters-project-period': async ({ side, filter }) => {
    await side(/^Студия/)
    await filter('Завтра')
    await filter(/^Ещё/)
  },
  'filters-labels-all': async ({ page, side, filter, escape }) => {
    await side(/^дизайн/)
    await filter(/^#дизайн/)
    await page.getByRole('menuitemcheckbox', { name: '#важное' }).click()
    await escape()
    await page.getByRole('radio', { name: 'Все' }).click()
  },
  'filters-no-matches': async ({ page, side, filter, escape }) => {
    await side(/^Студия/)
    await filter('Завтра')
    await filter(/^Метки/)
    await page.getByRole('menuitemcheckbox', { name: '#чтение' }).click()
    await escape()
  },
  // #161
  'details-subtasks': async ({ side, click }) => {
    await side(/^Все задачи/)
    await click(new RegExp('^' + task))
  },
  'new-task-subtasks': async ({ page, side, click }) => {
    await side(/^Все задачи/)
    await click('Новая задача')
    await page.getByLabel('Название', { exact: true }).fill('Подготовить презентацию')
    const child = page.getByLabel('Новая подзадача')
    for (const title of ['Шаг 1', 'Шаг 2']) {
      await child.fill(title)
      await child.press('Enter')
    }
  },
  // «Студия · #дизайн»: «лендинг» expanded by its arrow, «Отправить прототип команде» as a muted
  // context of its matching child, and the checked «Ответить на письмо команды» with an open child
  // (Q5 (#136) (а)). The two children come into the demo data for this reference.
  'row-children-expanded': async ({ page, reload, side, filter, click }) => {
    await patchTasks(page, reload, {
      'hand-off': { subtasks: [{ id: 'links', title: 'Собрать ссылки на макеты', done: false, tags: ['дизайн'] }] },
      email: { tags: ['дизайн'], subtasks: [{ id: 'screens', title: 'Приложить скриншоты экранов', done: false }] },
    })
    await side(/^Студия/)
    await filter(/^Метки/)
    await page.getByRole('menuitemcheckbox', { name: '#дизайн' }).click()
    await page.keyboard.press('Escape')
    await click('Подзадачи: ' + task)
  },
  'child-details': async ({ side, click }) => {
    await side(/^Все задачи/)
    await click('Подзадачи: ' + task)
    await click(task + ' › Собрать черновик')
  },
  // #162: «лендинг» is also in the note of the child «Собрать черновик».
  search: async ({ page, side }) => {
    await side(/^Все задачи/)
    await page.keyboard.press('Meta+KeyK')
    await page.keyboard.type('лендинг')
  },
  'search-all': async ({ page, side, click }) => {
    await side(/^Все задачи/)
    await page.keyboard.press('Meta+KeyK')
    await page.keyboard.type('лендинг')
    await click('Искать во всех задачах')
  },
  'search-empty': async ({ page, side }) => {
    await side(/^Все задачи/)
    await page.keyboard.press('Meta+KeyK')
    await page.keyboard.type('zzz')
  },
}

Object.assign(macShots, {
  // #164
  'today-recurring': (actions) => walk(actions),
  // The kinds of the MVP in the open list of «Повторение».
  'schedule-repeat': async (actions) => {
    await repeatPanel(actions)
    await actions.page.getByRole('combobox', { name: 'Правило повторения' }).click()
    await actions.settle()
  },
  'schedule-repeat-days': async (actions) => {
    await repeatPanel(actions)
    await actions.page.getByRole('combobox', { name: 'Правило повторения' }).click()
    await actions.page.getByRole('option', { name: 'По дням недели' }).click()
    await actions.settle()
  },
  'schedule-repeat-narrow': Object.assign((actions) => repeatPanel(actions), { size: [900, 900] }),
  // #165–#167: the series occurrence of 20.11, without «Убрать дату».
  'schedule-occurrence': async (actions) => {
    await walk(actions)
    await actions.click(/^Расписание/)
  },
  // #167: «Позвонить родителям» is skipped for this week. Taller than 1440×900, so that the skipped
  // row at the end of «Личное» is in the reference.
  'today-weekly': Object.assign(
    async ({ page, reload, side, click }) => {
      await patchTasks(page, reload, { 'week-call': { skipped: ['2026-11-16'] } })
      await side(/^Сегодня/)
      await click(/^Подвести итоги недели/)
    },
    { size: [1440, 1040] },
  ),
  'details-skip': Object.assign(
    async ({ page, reload, side, click }) => {
      await patchTasks(page, reload, { 'week-call': { skipped: ['2026-11-16'] } })
      await side(/^Сегодня/)
      await click(/^Подвести итоги недели/)
      await click('Инструменты времени: Подвести итоги недели')
    },
    { size: [1440, 1040] },
  ),
  // #168
  'calendar-month': ({ click }) => click('Календарь'),
  'calendar-day': async ({ page, click, settle }) => {
    await click('Календарь')
    await page.locator('.month-day.is-today').getByRole('button', { name: /^Ещё \d/ }).click()
    await settle()
  },
  'calendar-details': async ({ page, click, settle }) => {
    await click('Календарь')
    await page.locator('.month-day.is-today').getByRole('button', { name: task }).click()
    await settle()
  },
  'calendar-create': async ({ click }) => {
    await click('Календарь')
    await click('Добавить задачу на 20 нояб.')
  },
  'calendar-month-narrow': Object.assign(({ click }) => click('Календарь'), { size: [900, 900] }),
  // #169
  'calendar-undated': ({ click }) => click('Календарь'),
  // «лендинг» is dragged from 20.11 to 25.11; the moved preview is outlined under the notice.
  'calendar-drag': async ({ page, click, settle }) => {
    await click('Календарь')
    await page.locator('.month-day.is-today').getByRole('button', { name: task }).dragTo(page.getByRole('button', { name: 'Задачи на 25 нояб.' }))
    await page.getByRole('status').waitFor()
    await settle()
  },
})

// Time tools: every shot with a session runs on the Playwright clock (`clock: true`).
const timed = (steps, extra = {}) => Object.assign(steps, { clock: true }, extra)
Object.assign(macShots, {
  // #171
  'session-shelf-stopwatch': timed(async (actions) => {
    await startTool(actions, 'Секундомер')
    await actions.tick(3000)
  }),
  'session-shelf-paused': timed(async (actions) => {
    await startTool(actions, 'Секундомер')
    await actions.tick(3000)
    await actions.click('Пауза')
  }),
  'details-focus-history': async ({ page, side, click }) => {
    await side(/^Сегодня/)
    await click(new RegExp('^' + task))
    await scrollTo(page, '.inspector .detail-section:has(> h3:text-is("История фокуса"))')
  },
  // The ▶ menu of another task while the stopwatch of «лендинг» runs.
  'focus-busy': timed(async (actions) => {
    await startTool(actions, 'Секундомер')
    await actions.tick(3000)
    await actions.click('Инструменты времени: Собрать выводы из интервью')
  }),
  // #172
  'focus-page-stopwatch-idle': async ({ page, click, settle }) => {
    await click('Фокус')
    await page.getByRole('tab', { name: 'Секундомер' }).click()
    await settle()
  },
  // Two full pomodoros of the cycle, so that «Сбросить цикл: 2 из 4» is active (#173).
  'focus-page-idle': async ({ page, reload, click }) => {
    await seed(page, reload, { 'focus-cycle': 2 })
    await click('Фокус')
  },
  // «Итог дня» and «Последние записи» under the card; taller, so that both fit.
  'focus-day': Object.assign(
    async ({ click }) => {
      await click('Фокус')
    },
    { size: [1440, 1100] },
  ),
  // #173
  'session-shelf-pomodoro': timed(async (actions) => {
    await startTool(actions, 'Помодоро')
    await actions.tick(1500)
  }),
  'focus-page-pomodoro-running': timed(async (actions) => {
    await startTool(actions, 'Помодоро')
    await actions.tick(1500)
    await openOwner(actions)
  }),
  'focus-page-break': timed(async (actions) => {
    await startTool(actions, 'Помодоро')
    await actions.tick(1500)
    await openOwner(actions)
    await actions.click('Отдых')
    await actions.tick(2000)
  }),
  // The work interval ends naturally and the session waits for «Начать отдых».
  'focus-page-waiting': timed(async (actions) => {
    await startTool(actions, 'Помодоро')
    await openOwner(actions)
    await actions.page.clock.fastForward('25:01')
    await actions.settle()
  }),
  // #174
  'focus-adjust': timed(async (actions) => {
    await startTool(actions, 'Помодоро')
    await actions.tick(1500)
    await actions.page.getByRole('region', { name: 'Активная сессия фокуса' }).getByRole('button', { name: 'Изменить оставшееся время' }).click()
    await actions.settle()
    await actions.page.getByRole('dialog').waitFor()
  }),
  // #175: the write of the running stopwatch fails; the shelf and «Фокус» show it with «Повторить».
  'focus-save-error': timed(async (actions) => {
    await startTool(actions, 'Секундомер')
    await actions.tick(4000)
    await actions.page.evaluate((prefix) => localStorage.setItem(prefix + 'focus-save-fails', 'true'), storagePrefix)
    await actions.tick(1500)
    await openOwner(actions)
  }),
  // #176
  'pomodoro-settings': async ({ page, reload, click }) => {
    await seed(page, reload, { 'focus-cycle': 2 })
    await click('Фокус')
    await click('Параметры')
  },
  'pomodoro-settings-single': async ({ page, click, settle }) => {
    await click('Фокус')
    await click('Параметры')
    await page.getByLabel('Интервалов', { exact: true }).fill('1')
    await settle()
  },
  'pomodoro-launch': async ({ page, side, click }) => {
    await side(/^Сегодня/)
    await click('Инструменты времени: ' + task)
    await page.getByRole('menuitem', { name: 'Настроить помодоро…' }).click()
    await page.waitForTimeout(450)
  },
  // #177: «Собрать черновик» follows its parent, which keeps its own settings.
  'details-tools-child': async ({ page, reload, side, click }) => {
    await patchTasks(page, reload, {
      landing: { pomodoro: { settings: { count: 3, work: 50, short: 10, long: 20, after: 3 }, autoBreak: true, autoNext: false } },
    })
    await side(/^Все задачи/)
    await click('Подзадачи: ' + task)
    await click(task + ' › Собрать черновик')
    await scrollTo(page, '.inspector .tools-section')
  },
  // #177: «лендинг» keeps its own pomodoro settings.
  'details-tools': async ({ page, reload, side, click }) => {
    await patchTasks(page, reload, {
      landing: { pomodoro: { settings: { count: 3, work: 50, short: 10, long: 20, after: 3 }, autoBreak: true, autoNext: false } },
    })
    await side(/^Сегодня/)
    await click(new RegExp('^' + task))
    await scrollTo(page, '.inspector .tools-section')
  },
})

// #179–#181: the menu bar and notch demo of the prototype, `?demo=<state>`, on a smaller screen than
// the window, because it shows the top of the screen only.
for (const [id, size] of [
  ['menubar-panel', [1424, 584]],
  ['notch-collapsed', [1024, 400]],
  ['notch-expanded', [1024, 584]],
  ['notch-adjust', [1024, 584]],
  ['notch-idle', [1024, 584]],
]) {
  macShots[id] = Object.assign(() => {}, { query: `?demo=${id === 'menubar-panel' ? 'menubar' : id}`, size })
}

// #185–#187, in a 1280×820 window: the week with the pending results, a subtask under its parent,
// the timeline with rest, pauses and completions, and the four empty states side by side
// (`?report-states`).
Object.assign(macShots, {
  'report-summary': Object.assign(({ click }) => click('Отчёт'), { size: [1280, 820] }),
  'report-timeline': Object.assign(
    async ({ page, click, settle }) => {
      await click('Отчёт')
      await page.getByRole('tab', { name: 'Хронология' }).click()
      await settle()
    },
    { size: [1280, 820] },
  ),
  'report-empty': Object.assign(({ click }) => click('Отчёт'), { size: [1280, 820], query: '?report-states' }),
})

// #189–#193: the account dialog of the prototype, which has no sso: the code is 246810. «Войти» in the
// header opens the account menu with «Войти…» and «Настройки…» (#238).
const account = (name) => async (actions) => {
  await actions.side(/^Сегодня/)
  await actions.click(/^Войти$/)
  await actions.page.getByRole('menuitem', { name: 'Войти…' }).click()
  if (name) await actions.page.getByRole('button', { name }).click()
  await actions.settle()
}
const typeIn = async (page, label, value) => page.getByLabel(label, { exact: true }).fill(value)
Object.assign(macShots, {
  'account-sign-in': account(),
  // Sending the code fails, so that the error with «Повторить» shows.
  'account-sign-up': async (actions) => {
    await seed(actions.page, actions.reload, { 'account-mail-fails': true })
    await account('Создать аккаунт')(actions)
    await typeIn(actions.page, 'Email', 'anna@example.com')
    await typeIn(actions.page, 'Пароль', 'steady-2026')
    await actions.page.getByRole('button', { name: 'Создать аккаунт' }).click()
    await actions.settle()
  },
  // A wrong code, 12 s after the code was sent (Q19 (#136) (а)).
  'account-confirm-email': timed(async (actions) => {
    await account('Создать аккаунт')(actions)
    await actions.freeze()
    await typeIn(actions.page, 'Email', 'anna@example.com')
    await typeIn(actions.page, 'Пароль', 'steady-2026')
    await actions.page.getByRole('button', { name: 'Создать аккаунт' }).click()
    await actions.settle()
    await typeIn(actions.page, 'Код', '246801')
    await actions.page.getByRole('button', { name: 'Подтвердить' }).click()
    await actions.tick(12_000)
  }),
  // The second step: the code and the new password.
  'account-reset-password': timed(async (actions) => {
    await account('Забыли пароль?')(actions)
    await actions.freeze()
    await typeIn(actions.page, 'Email', 'anna@example.com')
    await actions.page.getByRole('button', { name: 'Получить код' }).click()
    await actions.settle()
    await typeIn(actions.page, 'Код', '246810')
    await typeIn(actions.page, 'Новый пароль', 'new-steady-2026')
    await actions.tick(5_000)
  }),
  // After signing in as a guest with tasks, results and changed pomodoro settings (#192, #193).
  'guest-import-offer': (actions) => importOffer(actions),
  // #192: the move fails and the offer keeps the data with «Повторить».
  'guest-import-error': async (actions) => {
    await importOffer(actions, { 'account-import-fails': true })
    await actions.page.getByRole('button', { name: 'Перенести', exact: true }).click()
    await actions.page.getByRole('alert').waitFor()
    await actions.settle()
  },
})

// #238: «Настройки…» of the account menu, signed in as Анна and as a guest.
const signedIn = { account: 'anna@example.com', 'profile-name': 'Анна' }
Object.assign(macShots, {
  settings: async (actions) => {
    await seed(actions.page, actions.reload, signedIn)
    await actions.side(/^Сегодня/)
    await actions.click(/^Аккаунт$/)
    await actions.click('Настройки…')
  },
  'settings-guest': async (actions) => {
    await actions.side(/^Сегодня/)
    await actions.click(/^Войти$/)
    await actions.page.getByRole('menuitem', { name: 'Настройки…' }).click()
    await actions.settle()
  },
})

// #390: the deletion of the account, on the Mac from its dialog and on the phone from its page. The password of the
// prototype is steady-2026; `account-offline` and `account-silent` make the network and the answer fail.
const wrongPassword = async (actions) => {
  await typeIn(actions.page, 'Пароль', 'not-this-one')
  await actions.page.getByRole('button', { name: 'Удалить аккаунт', exact: true }).click()
  await actions.tick(1600)
}
const deletionShots = (open) => {
  const shot = (steps, flags = {}) => timed(async (actions) => {
    await actions.freeze()
    await open(actions, { ...signedIn, ...flags })
    await steps?.(actions)
  })
  const press = async ({ page, tick }, wait) => {
    await typeIn(page, 'Пароль', 'steady-2026')
    await page.getByRole('button', { name: 'Удалить аккаунт', exact: true }).click()
    await tick(wait)
  }
  return {
    'account-delete': shot(),
    'account-delete-wrong': shot(wrongPassword),
    'account-delete-attempts': shot(async (actions) => {
      for (let attempt = 0; attempt < 5; attempt++) await wrongPassword(actions)
    }),
    'account-delete-offline': shot(null, { 'account-offline': true }),
    'account-delete-silent': shot((actions) => press(actions, 1600), { 'account-silent': true }),
    'account-deleting': shot((actions) => press(actions, 300)),
    'account-deleted': shot((actions) => press(actions, 1600)),
  }
}
const openDeletion = async (actions, values) => {
  await seed(actions.page, actions.reload, values)
  await actions.side(/^Сегодня/)
  await actions.click(/^Аккаунт$/)
  await actions.click('Удалить аккаунт…')
}
Object.assign(macShots, {
  account: async (actions) => {
    await seed(actions.page, actions.reload, signedIn)
    await actions.side(/^Сегодня/)
    await actions.click(/^Аккаунт$/)
  },
  ...deletionShots(openDeletion),
  // The stopwatch of «лендинг» runs, and the question names it.
  'account-delete-session': timed(async (actions) => {
    await seed(actions.page, actions.reload, signedIn)
    await startTool(actions, 'Секундомер')
    await actions.tick(6000)
    await actions.click(/^Аккаунт$/)
    await actions.click('Удалить аккаунт…')
  }),
  // Another device learns from sso that the account is gone.
  'account-gone': (actions) => deletedElsewhere(actions),
})
async function deletedElsewhere({ page, reload, settle }) {
  await seed(page, reload, { ...signedIn, 'account-deleted-elsewhere': true })
  await page.evaluate(() => document.activeElement?.blur())
  await settle()
}

async function importOffer(actions, flags = {}) {
  const plan = { settings: { count: 4, work: 30, short: 5, long: 15, after: 4 }, autoBreak: false, autoNext: false }
  await seed(actions.page, actions.reload, { 'focus-plan': plan, ...flags })
  await account()(actions)
  await typeIn(actions.page, 'Email', 'anna@example.com')
  await typeIn(actions.page, 'Пароль', 'steady-2026')
  await actions.page.getByRole('button', { name: 'Войти', exact: true }).click()
  await actions.settle()
}

// The owner in the session shelf opens «Фокус»; the start notice may still cover it.
async function openOwner({ page, settle }) {
  await page.getByRole('region', { name: 'Активная сессия фокуса' }).getByRole('button', { name: task }).dispatchEvent('click')
  await settle()
}

async function startTool(actions, tool) {
  await actions.side(/^Сегодня/)
  await actions.freeze()
  await actions.click('Инструменты времени: ' + task)
  await actions.page.getByRole('menuitem', { name: tool, exact: true }).click()
  await actions.settle()
}

// Scrolls the inspector so that a section of the details is in the middle of it.
async function scrollTo(page, selector) {
  await page.locator(selector).evaluate((node) => node.scrollIntoView({ block: 'center' }))
  await page.waitForTimeout(200)
}

// Writes values into the stored prototype data and reloads.
async function seed(page, reload, values) {
  await page.evaluate(([prefix, values]) => {
    for (const [key, value] of Object.entries(values)) localStorage.setItem(prefix + key, JSON.stringify(value))
  }, [storagePrefix, values])
  await reload()
}

async function walk({ side, click }) {
  await side(/^Сегодня/)
  await click(/^Прогулка перед работой/)
}

async function repeatPanel(actions) {
  await walk(actions)
  await actions.click(/^Расписание/)
  await actions.click(/^Повтор/)
}

// Changes demo tasks in the stored prototype data and reloads, for states the demo data lacks.
async function patchTasks(page, reload, patches) {
  await page.evaluate(([prefix, patches]) => {
    const tasks = JSON.parse(localStorage.getItem(prefix + 'tasks'))
    localStorage.setItem(prefix + 'tasks', JSON.stringify(tasks.map((task) => ({ ...task, ...patches[task.id] }))))
  }, [storagePrefix, patches])
  await reload()
}

async function scheduleTime({ side, click }) {
  await side(/^Сегодня/)
  await click(new RegExp('^' + task))
  await click(/^Расписание/)
  await click(/^Время/)
}

// Selects the first occurrence of a phrase in a rich text field, as a drag over it would.
async function selectText(page, field, phrase) {
  await field.evaluate((node, text) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    for (let current = walker.nextNode(); current; current = walker.nextNode()) {
      const start = current.textContent.indexOf(text)
      if (start < 0) continue
      const range = document.createRange()
      range.setStart(current, start)
      range.setEnd(current, start + text.length)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      return
    }
    throw new Error(`No «${text}» in the field`)
  }, phrase)
  await page.waitForTimeout(200)
}

// The phones pick a list in the ☰ «Списки и проекты» drawer, which closes on the choice. Their MVP
// shots open with `?storage=local`, so that they keep their data like the Mac and `seed` and
// `patchTasks` work on them too, and with `?create=minimal`, the ＋ sheet of the phone MVP (M9 (#136)).
const list = async ({ click, side }, name) => (await click('Списки и проекты'), side(name))
// The bottom bar of the phone: «Задачи», «Календарь», «Фокус» and «Ещё» with «Отчёт» and «Настройки».
const nav = async ({ page, settle }, name) => {
  const bar = page.getByRole('navigation', { name: 'Разделы Steady' })
  if (['Отчёт', 'Настройки'].includes(name)) await bar.getByRole('button', { name: 'Ещё', exact: true }).click()
  await bar.getByRole('button', { name, exact: true }).click()
  await settle()
}
// The details sheet of «лендинг» from «Сегодня».
const landing = async (actions) => {
  await list(actions, /^Сегодня/)
  await actions.click(new RegExp('^' + task))
}
// Scrolls the open sheet so that a section is in the middle of it.
const sheetTo = (page, heading) => scrollTo(page, `.ios-task-sheet .detail-section:has(> h3:text-matches("^${heading}"))`)
// A long press in the drawer opens the menu of a project or a label (M13 (#136)).
const longPress = async ({ page, settle }, name) => {
  await page.getByRole('complementary', { name: 'Списки и проекты' }).getByRole('button', { name }).dispatchEvent('contextmenu')
  await settle()
}
// A tool of the ▶ menu of «лендинг» in «Сегодня», on the frozen clock.
async function phoneTool(actions, tool) {
  await list(actions, /^Сегодня/)
  await actions.freeze()
  await actions.click('Инструменты времени: ' + task)
  await actions.page.getByRole('menuitem', { name: tool, exact: true }).click()
  await actions.settle()
}
// The pomodoro that «Начать» of «Фокус» starts without a task.
async function phonePomodoro(actions) {
  await actions.freeze()
  await nav(actions, 'Фокус')
  await actions.click('Начать')
  await actions.tick(1500)
}

const phoneShots = {
  // #148
  // Taller than the phone screen, so that every group down to «Обучение» is in the reference.
  'tasks-today': Object.assign((actions) => list(actions, /^Сегодня/), { height: { ios: 1140, android: 1160 } }),
  'tasks-tomorrow': (actions) => list(actions, /^Завтра/),
  'tasks-next7': (actions) => list(actions, /^Следующие 7 дней/),
  'lists-drawer': async (actions) => {
    await list(actions, /^Сегодня/)
    await actions.click('Списки и проекты')
  },
  // #149
  'tasks-all': Object.assign((actions) => list(actions, /^Все задачи/), { height: { ios: 1370, android: 1380 } }),
  'tasks-inbox': (actions) => list(actions, /^Входящие/),
  'tasks-done': (actions) => list(actions, /^Выполненные/),
  // #150
  'empty-storage': Object.assign((actions) => list(actions, /^Сегодня/), { params: { tasks: 'empty' } }),
  'empty-list': async (actions) => {
    // The same deletion as on the Mac, from the details sheet of the task.
    await list(actions, /^Завтра/)
    await actions.click(/^Провести дизайн-ревью/)
    await actions.click('Удалить задачу')
    await actions.page.getByRole('status').waitFor({ state: 'detached', timeout: 10_000 })
  },
  // #147, #204: the minimal create sheet that ＋ opens, with «Подробнее» to the full form (M9).
  'create-sheet': async (actions) => {
    await list(actions, /^Сегодня/)
    await actions.click('Новая задача')
    await actions.page.getByLabel('Название', { exact: true }).fill('Позвонить в банк')
  },
  // #203
  'task-details': (actions) => landing(actions),
  'priority-menu': async (actions) => {
    await landing(actions)
    await actions.click(/^Приоритет:/)
  },
  // #204, #206: the full form from «Подробнее», with a title and a note whose words are highlighted.
  'create-form': async (actions) => {
    await fullForm(actions, 'Позвонить в банк')
    const note = actions.page.getByRole('textbox', { name: 'Заметка новой задачи' })
    await note.click()
    await actions.page.keyboard.type('Уточнить лимит по карте до пятницы')
    await selectText(actions.page, note, 'лимит по карте')
    await actions.click('Выделение')
    await actions.page.getByLabel('Название', { exact: true }).focus()
    await actions.page.waitForTimeout(800)
    await actions.settle()
  },
  // #205
  'create-undo': async (actions) => {
    await list(actions, /^Сегодня/)
    await actions.click('Новая задача')
    await actions.page.getByLabel('Название', { exact: true }).fill('Позвонить в банк')
    await actions.click('Готово')
    await actions.page.getByRole('status').waitFor()
  },
  // #206: the note in edit with the formatting bar over the keyboard (M10).
  'details-note': async (actions) => {
    await landing(actions)
    const note = actions.page.getByRole('textbox', { name: 'Заметка', exact: true })
    await note.click()
    await selectText(actions.page, note, 'Бриф')
    await actions.settle()
  },
  // #207
  'delete-notice': async (actions) => {
    await landing(actions)
    await actions.click('Удалить задачу')
    await actions.page.getByRole('status').waitFor()
  },
  'trash-list': (actions) => list(actions, /^Удалённые/),
  'trash-details': async (actions) => {
    await list(actions, /^Удалённые/)
    await actions.click(/^Перенести старую папку/)
  },
  'trash-empty': async (actions) => {
    await list(actions, /^Удалённые/)
    await actions.click('Восстановить: Перенести старую папку')
  },
  // #208
  'schedule-time': async (actions) => {
    await landing(actions)
    await actions.click(/^Расписание/)
    await actions.click(/^Время/)
  },
}

// #140 on the phones (#209–#214).
Object.assign(phoneShots, {
  // #209, with the week line and «Открыть в отчёте» of #233
  'project-list': (actions) => list(actions, /^Студия/),
  'project-picker': async (actions) => {
    await list(actions, /^Все задачи/)
    await actions.click(new RegExp('^' + task))
    await actions.page.getByRole('combobox', { name: 'Проект' }).click()
    await actions.settle()
  },
  'new-project': async (actions) => {
    await actions.click('Списки и проекты')
    await actions.click('Новый проект')
    await actions.page.keyboard.type('Ремонт')
  },
  // #210: «⋯» in the heading of «Студия» with the colours open from the keyboard.
  'project-menu': Object.assign(
    async (actions) => {
      await list(actions, /^Студия/)
      await actions.click('Меню проекта Студия')
      await actions.page.getByRole('menuitem', { name: 'Цвет' }).focus()
      await actions.page.keyboard.press('ArrowRight')
      await actions.settle()
    },
    { keepPointer: true },
  ),
  // A long press on «Студия» in the drawer, then «Переименовать».
  'project-rename': async (actions) => {
    await actions.click('Списки и проекты')
    await longPress(actions, /^Студия/)
    await actions.page.getByRole('menuitem', { name: 'Переименовать' }).click()
    await actions.page.keyboard.type('Студия дизайна')
  },
  // «Обучение» goes to the archive; its list is open under the drawer with «Архив проектов» expanded.
  'project-archived': async (actions) => {
    await actions.click('Списки и проекты')
    await longPress(actions, /^Обучение/)
    await actions.page.getByRole('menuitem', { name: 'В архив' }).click()
    await actions.settle()
    await actions.click(/^Архив проектов/)
    await actions.side(/^Обучение/)
    await actions.click('Списки и проекты')
    await actions.click(/^Архив проектов/)
  },
  // #211
  'label-list': (actions) => list(actions, /^дизайн/),
  'details-labels': async (actions) => {
    await landing(actions)
    await sheetTo(actions.page, 'Метки')
  },
  'label-picker': async (actions) => {
    await landing(actions)
    await sheetTo(actions.page, 'Метки')
    await actions.click(/^Метка$/)
    await actions.page.keyboard.type('важн')
  },
  // «чтение» is deleted from the heading of its list, its notice is still up while the menu of
  // «важное» is open.
  'label-menu': async (actions) => {
    await list(actions, /^чтение/)
    await actions.click('Меню метки чтение')
    await actions.page.getByRole('menuitem', { name: 'Удалить' }).click()
    await actions.page.getByRole('status').waitFor()
    await list(actions, /^важное/)
    await actions.click('Меню метки важное')
  },
  // #212
  'filters-project-period': async (actions) => {
    await list(actions, /^Студия/)
    await actions.filter('Завтра')
    await actions.filter(/^Ещё/)
  },
  'filters-labels-all': async (actions) => {
    await list(actions, /^дизайн/)
    await actions.filter(/^#дизайн/)
    await actions.page.getByRole('checkbox', { name: '#важное' }).click()
    await actions.page.getByRole('radio', { name: 'Все' }).click()
    await actions.settle()
  },
  'filters-no-matches': async (actions) => {
    await list(actions, /^Студия/)
    await actions.filter('Завтра')
    await actions.filter(/^Метки/)
    await actions.page.getByRole('checkbox', { name: '#чтение' }).click()
    await actions.click('Готово')
  },
  // #213
  'details-subtasks': async (actions) => {
    await landing(actions)
    await sheetTo(actions.page, 'Подзадачи')
  },
  'new-task-subtasks': async (actions) => {
    await fullForm(actions, 'Подготовить презентацию')
    const child = actions.page.getByLabel('Новая подзадача')
    for (const title of ['Шаг 1', 'Шаг 2']) {
      await child.fill(title)
      await child.press('Enter')
    }
  },
  // The same data as on the Mac: «Студия · #дизайн» with «лендинг» expanded by its arrow.
  'row-children-expanded': Object.assign(
    async (actions) => {
      await patchTasks(actions.page, actions.reload, {
        'hand-off': { subtasks: [{ id: 'links', title: 'Собрать ссылки на макеты', done: false, tags: ['дизайн'] }] },
        email: { tags: ['дизайн'], subtasks: [{ id: 'screens', title: 'Приложить скриншоты экранов', done: false }] },
      })
      await list(actions, /^Студия/)
      await actions.filter(/^Метки/)
      await actions.page.getByRole('checkbox', { name: '#дизайн' }).click()
      await actions.click('Готово')
      await actions.click('Подзадачи: ' + task)
    },
    { height: { ios: 1000, android: 1040 } },
  ),
  'child-details': async (actions) => {
    await list(actions, /^Все задачи/)
    await actions.click('Подзадачи: ' + task)
    await actions.click(task + ' › Собрать черновик')
  },
  // #214
  search: async (actions) => {
    await list(actions, /^Все задачи/)
    await actions.click('Поиск')
    await actions.page.keyboard.type('лендинг')
  },
  'search-all': async (actions) => {
    await list(actions, /^Все задачи/)
    await actions.click('Поиск')
    await actions.page.keyboard.type('лендинг')
    await actions.click('Искать во всех задачах')
  },
  'search-empty': async (actions) => {
    await list(actions, /^Все задачи/)
    await actions.click('Поиск')
    await actions.page.keyboard.type('zzz')
  },
})

// #141 on the phones (#215–#219, #221).
const walkSheet = async (actions) => {
  await list(actions, /^Сегодня/)
  await actions.click(/^Прогулка перед работой/)
}
const repeatSheet = async (actions) => {
  await walkSheet(actions)
  await actions.click(/^Расписание/)
  await actions.click(/^Повтор/)
  await actions.page.getByRole('combobox', { name: 'Правило повторения' }).click()
  await actions.settle()
}
Object.assign(phoneShots, {
  // #215
  'today-recurring': (actions) => walkSheet(actions),
  'schedule-repeat': (actions) => repeatSheet(actions),
  'schedule-repeat-days': async (actions) => {
    await repeatSheet(actions)
    await actions.page.getByRole('option', { name: 'По дням недели' }).click()
    await actions.settle()
  },
  // #216–#218: the series occurrence of 20.11.
  'schedule-occurrence': async (actions) => {
    await walkSheet(actions)
    await actions.click(/^Расписание/)
  },
  // #218: «Позвонить родителям» is skipped for this week; taller, so that its row at the end of
  // «Личное» is in the reference.
  'today-weekly': Object.assign(
    async (actions) => {
      await patchTasks(actions.page, actions.reload, { 'week-call': { skipped: ['2026-11-16'] } })
      await list(actions, /^Сегодня/)
    },
    { height: { ios: 1300, android: 1320 } },
  ),
  'details-skip': async (actions) => {
    await patchTasks(actions.page, actions.reload, { 'week-call': { skipped: ['2026-11-16'] } })
    await list(actions, /^Сегодня/)
    await actions.click(/^Подвести итоги недели/)
  },
  // #219
  'calendar-month': (actions) => nav(actions, 'Календарь'),
  'calendar-details': async (actions) => {
    await nav(actions, 'Календарь')
    await actions.click(new RegExp('^' + task))
  },
  // ＋ on 24.11, so that the sheet names the day of the calendar.
  'calendar-create': async (actions) => {
    await nav(actions, 'Календарь')
    await actions.click('24 ноября 2026')
    await actions.click('Новая задача')
  },
  // #219, #223, #231, #239: the bottom bar with «Ещё» open.
  'module-nav': async (actions) => {
    await list(actions, /^Сегодня/)
    await actions.click('Ещё')
  },
  // #221: the groups under the chosen day; taller, so that both fit.
  'calendar-undated': Object.assign((actions) => nav(actions, 'Календарь'), { height: { ios: 1320, android: 1340 } }),
})

// #142 on the phones (#220, #223–#228). Every shot with a session runs on the Playwright clock.
const chip = async ({ page, settle }) => {
  await page.getByRole('button', { name: /^Панель фокуса/ }).click()
  await settle()
}
Object.assign(phoneShots, {
  // #220
  'tools-menu': async (actions) => {
    await list(actions, /^Сегодня/)
    await actions.click('Инструменты времени: ' + task)
  },
  // The stopwatch of «лендинг» runs: a capsule in the header of the iPhone (M3), the chip of Android
  // with its panel.
  'session-island': timed(
    async (actions) => {
      await phoneTool(actions, 'Секундомер')
      await actions.tick(3000)
    },
    { only: 'ios' },
  ),
  'session-chip': timed(
    async (actions) => {
      await phoneTool(actions, 'Секундомер')
      await actions.tick(3000)
      await chip(actions)
    },
    { only: 'android' },
  ),
  // «Собрать выводы из интервью» has a stopwatch result that waits to be sent (#230).
  'details-focus-history': async (actions) => {
    await list(actions, /^Сегодня/)
    await actions.click(/^Собрать выводы из интервью/)
    await sheetTo(actions.page, 'История фокуса')
  },
  // The ▶ menu of another task while the stopwatch of «лендинг» runs.
  'focus-busy': timed(async (actions) => {
    await phoneTool(actions, 'Секундомер')
    await actions.tick(3000)
    await nav(actions, 'Задачи')
    await actions.click('Инструменты времени: Собрать выводы из интервью')
  }),
  // #223
  'focus-page-stopwatch-idle': async (actions) => {
    await nav(actions, 'Фокус')
    await actions.page.getByRole('tab', { name: 'Секундомер' }).click()
    await actions.settle()
  },
  // Two full pomodoros of the cycle, so that «Сбросить цикл: 2 из 4» is active (#224).
  'focus-page-idle': async (actions) => {
    await seed(actions.page, actions.reload, { 'focus-cycle': 2 })
    await nav(actions, 'Фокус')
  },
  // «Итог дня» and «Последние записи» under the card; taller, so that both fit.
  'focus-day': Object.assign((actions) => nav(actions, 'Фокус'), { height: { ios: 1240, android: 1250 } }),
  // #224: ▶ → «Помодоро» opens the full-screen «Фокус» of the task.
  'focus-fullscreen': timed(async (actions) => {
    await phoneTool(actions, 'Помодоро')
    await actions.tick(1500)
  }),
  'focus-page-pomodoro-running': timed((actions) => phonePomodoro(actions)),
  'focus-page-break': timed(async (actions) => {
    await phonePomodoro(actions)
    await actions.click('Отдых')
    await actions.tick(2000)
  }),
  // The work interval ends naturally and the session waits for «Начать отдых».
  'focus-page-waiting': timed(async (actions) => {
    await actions.freeze()
    await nav(actions, 'Фокус')
    await actions.click('Начать')
    await actions.page.clock.fastForward('25:01')
    await actions.settle()
  }),
  'session-chip-open': timed(
    async (actions) => {
      await phonePomodoro(actions)
      await chip(actions)
    },
    { only: 'android' },
  ),
  // #225
  'focus-adjust': timed(async (actions) => {
    await phonePomodoro(actions)
    await actions.click('Изменить оставшееся время')
    await actions.page.getByRole('dialog').waitFor()
  }),
  // #226
  'focus-paused': timed(async (actions) => {
    await phonePomodoro(actions)
    await actions.click('Пауза')
    await actions.tick(2000)
  }),
  // The write of the running stopwatch fails; «Фокус» and the indicator show it with «Повторить».
  'focus-save-error': timed(async (actions) => {
    await phoneTool(actions, 'Секундомер')
    await actions.tick(4000)
    await actions.page.evaluate((prefix) => localStorage.setItem(prefix + 'focus-save-fails', 'true'), storagePrefix)
    await actions.tick(1500)
    if (actions.platform === 'android') await chip(actions)
  }),
  // #227
  'pomodoro-settings': async (actions) => {
    await seed(actions.page, actions.reload, { 'focus-cycle': 2 })
    await nav(actions, 'Фокус')
    await actions.click('Параметры')
  },
  'pomodoro-settings-single': async (actions) => {
    await nav(actions, 'Фокус')
    await actions.click('Параметры')
    await actions.page.getByLabel('Число интервалов', { exact: true }).fill('1')
    await actions.settle()
  },
  'pomodoro-launch': async (actions) => {
    await list(actions, /^Сегодня/)
    await actions.click('Инструменты времени: ' + task)
    await actions.page.getByRole('menuitem', { name: 'Настроить помодоро…' }).click()
    await actions.settle()
  },
  // #228: «лендинг» keeps its own pomodoro settings, as on the Mac.
  'details-tools': async (actions) => {
    await patchTasks(actions.page, actions.reload, {
      landing: { pomodoro: { settings: { count: 3, work: 50, short: 10, long: 20, after: 3 }, autoBreak: true, autoNext: false } },
    })
    await landing(actions)
    await sheetTo(actions.page, 'Инструменты')
  },
})

// #144 on the phones (#230–#233): «Отчёт» from «Ещё» (M5).
Object.assign(phoneShots, {
  'report-summary': (actions) => nav(actions, 'Отчёт'),
  'report-timeline': async (actions) => {
    await nav(actions, 'Отчёт')
    await actions.page.getByRole('tab', { name: 'Хронология' }).click()
    await actions.settle()
  },
  // The four empty states side by side, as on the Mac (`?report-states`); taller, so that all four fit.
  'report-empty': Object.assign((actions) => nav(actions, 'Отчёт'), { params: { 'report-states': '' }, height: { ios: 1040, android: 1060 } }),
  // #232: «Студия», #дизайн or #важное, by tasks with the subtask under its parent.
  'report-filters': async (actions) => {
    await nav(actions, 'Отчёт')
    await actions.page.getByRole('combobox', { name: 'Проект отчёта' }).click()
    await actions.page.getByRole('option', { name: 'Студия' }).click()
    await actions.click(/^Метки/)
    for (const label of ['#дизайн', '#важное']) await actions.page.getByRole('checkbox', { name: label }).click()
    await actions.click('Готово')
  },
  // #233: the week line and «Открыть в отчёте» of «Студия», the same screen as `project-list`.
  'project-summary': (actions) => list(actions, /^Студия/),
})

// #145 and «Настройки» on the phones (#234–#236, #239, M11, M15): the account lives in «Настройки» of
// «Ещё», signed in as Анна unless the shot shows the guest.
const phoneSettings = async (actions, values = signedIn) => {
  await seed(actions.page, actions.reload, values)
  await nav(actions, 'Настройки')
}
const phoneSignIn = async (actions, values = {}) => {
  await phoneSettings(actions, values)
  await actions.click(/^Войти/)
}
Object.assign(phoneShots, {
  // #239
  settings: (actions) => phoneSettings(actions),
  'settings-profile': async (actions) => {
    await phoneSettings(actions)
    await actions.click('Профиль: Анна')
  },
  'settings-appearance': async (actions) => {
    await phoneSettings(actions)
    await actions.click(/^Внешний вид/)
  },
  // #230: the account page with the results that wait to be sent, and with an ended session.
  'account-menu-pending': async (actions) => {
    await phoneSettings(actions)
    await actions.click(/^anna@example\.com/)
  },
  'account-menu-lapsed': async (actions) => {
    await phoneSettings(actions, { ...signedIn, 'account-session-closed': true })
    await actions.click(/^anna@example\.com/)
  },
  // #234
  'account-sign-in': (actions) => phoneSignIn(actions),
  'account-reset-password': timed(async (actions) => {
    await phoneSignIn(actions)
    await actions.click('Забыли пароль?')
    await actions.freeze()
    await typeIn(actions.page, 'Email', 'anna@example.com')
    await actions.click('Получить код')
    await typeIn(actions.page, 'Код', '246810')
    await typeIn(actions.page, 'Новый пароль', 'new-steady-2026')
    await actions.tick(5_000)
  }),
  // #235, #236: a guest with tasks, results and changed pomodoro settings signs in.
  'guest-import-offer': async (actions) => {
    const plan = { settings: { count: 4, work: 30, short: 5, long: 15, after: 4 }, autoBreak: false, autoNext: false }
    await phoneSignIn(actions, { 'focus-plan': plan })
    await typeIn(actions.page, 'Email', 'anna@example.com')
    await typeIn(actions.page, 'Пароль', 'steady-2026')
    await actions.page.getByRole('button', { name: 'Войти', exact: true }).click()
    await actions.settle()
  },
})

// #390: the same deletion as on the Mac, as pages of «Настройки».
const phoneDeletion = async (actions, values) => {
  await phoneSettings(actions, values)
  await actions.click(/^anna@example\.com/)
  await actions.click('Удалить аккаунт…')
}
Object.assign(phoneShots, {
  'settings-guest': (actions) => phoneSettings(actions, {}),
  ...deletionShots(phoneDeletion),
  'account-delete-session': timed(async (actions) => {
    await seed(actions.page, actions.reload, signedIn)
    await phoneTool(actions, 'Секундомер')
    await actions.tick(3000)
    await nav(actions, 'Настройки')
    await actions.click(/^anna@example\.com/)
    await actions.click('Удалить аккаунт…')
  }),
  'account-gone': (actions) => deletedElsewhere(actions),
})

// «＋» → «Подробнее»: the full form keeps the title of the sheet.
async function fullForm(actions, title) {
  await list(actions, /^Сегодня/)
  await actions.click('Новая задача')
  await actions.page.getByLabel('Название', { exact: true }).fill(title)
  await actions.click('Подробнее')
}

const mvpShots = Object.fromEntries([
  ...Object.entries(macShots).map(([id, steps]) => [`mac-${id}`, { platform: 'mac', id, steps }]),
  ...Object.keys(phones).flatMap((platform) =>
    // `only` keeps a reference to one platform: the capsule of the iPhone, the chip of Android.
    Object.entries(phoneShots).filter(([, steps]) => !steps.only || steps.only === platform)
      .map(([id, steps]) => [`${platform}-${id}`, { platform, id, steps }]),
  ),
])

async function mvp(theme) {
  // A platform name stands for all of its references.
  const keys = Object.keys(mvpShots)
  const ids = only.length ? only.flatMap((arg) => (arg in phones || arg === 'mac' ? keys.filter((key) => key.startsWith(arg + '-')) : [arg])) : keys
  for (const key of ids) {
    if (!mvpShots[key]) throw new Error(`Unknown reference ${key}; use mac, ios, android or <platform>-<id>`)
    const { platform, id, steps } = mvpShots[key]
    const phone = phones[platform]
    const [width, height] = phone?.size ?? [1440, 900]
    await capture({
      file: phone?.file ?? macFile,
      query: phone ? '?' + new URLSearchParams({ storage: 'local', create: 'minimal', ...steps.params }) : steps.query,
      size: steps.size ?? [width, steps.height?.[platform] ?? height],
      theme,
      clock: steps.clock,
      platform,
      scale: phone ? 2 : 1,
      out: join(process.env.CAPTURE_OUT ?? join(here, 'mvp'), `${platform}-${theme}-${id}.png`),
      steps: async (actions) => {
        await actions.resetStorage()
        await steps(actions)
        // Keep the pointer off the controls so no hover state lands in the reference, unless the
        // reference shows a tooltip.
        if (!steps.keepPointer) await actions.page.mouse.move(0, 0)
        await actions.shot()
      },
    })
  }
}

// «Ассистент» on Mac: variant A of its throwaway prototype (#329, #332). `state` and `scenario` are
// the menus of the yellow prototype bar, which the reference leaves out; a list of scenarios is a talk
// of several messages, and `press` is the button of the last card. `steps` go on from there. `clock`
// freezes the time, so that a running session shows the same seconds in every capture.
const assistantShots = {
  empty: {},
  create: { scenario: 'Текст → задачи' },
  'create-applied': { scenario: 'Текст → задачи', press: 'Добавить 3' },
  'create-cancelled': { scenario: 'Текст → задачи', press: 'Не надо' },
  move: { scenario: 'Перенос пачкой' },
  stale: { state: 'Карточка устарела', scenario: 'Перенос пачкой', press: 'Перенести 3' },
  subtasks: { scenario: 'Подзадачи' },
  delete: { scenario: 'Удаление' },
  'delete-after-note': { scenario: 'Prompt injection' },
  tasks: { scenario: 'Вопрос по датам' },
  notes: { scenario: 'Поиск по смыслу' },
  report: { scenario: 'Отчёт' },
  choices: { scenario: 'Уточнение' },
  consent: { state: 'Первый запуск: согласие' },
  offline: { state: 'Нет сети' },
  limit: { state: 'Дневной лимит' },
  error: { state: 'Ответ оборвался', scenario: 'Перенос пачкой' },
  'narrow-create': { scenario: 'Текст → задачи', size: [900, 800] },
  // #332: the card that the next message closed.
  'closed-by-message': { scenario: ['Текст → задачи', 'Уточнение'] },
  // The section of «Настройки».
  'settings-on': { steps: assistantSettings },
  'settings-disable': { steps: async (actions) => (await assistantSettings(actions), await actions.press('Отключить…')) },
  'settings-disable-history': {
    steps: async (actions) => (await assistantSettings(actions), await actions.press('Отключить…'), await actions.page.getByText('Удалить историю чатов').click()),
  },
  'settings-off': {
    steps: async (actions) => {
      await assistantSettings(actions)
      await actions.press('Отключить…')
      await actions.press('Отключить')
    },
  },
  'settings-guest': { state: 'Гость', steps: (actions) => assistantSettings(actions, 'Войти') },
  'settings-beta': { state: 'Аккаунт не из беты', steps: assistantSettings },
  // The past chats.
  history: { scenario: 'Вопрос по датам', steps: ({ press }) => press('Прошлые чаты') },
  'history-delete': { steps: async ({ press }) => (await press('Прошлые чаты'), await press('Удалить чат «Что купить к празднику?»')) },
  'history-empty': {
    steps: async ({ page, press }) => {
      await press('Прошлые чаты')
      const remove = page.getByRole('button', { name: /^Удалить чат/ })
      while (await remove.count()) {
        await remove.first().click()
        await press('Удалить')
      }
    },
  },
  // A past chat without the consent is open for reading.
  'history-off': { steps: (actions) => pastChatWithoutConsent(actions) },
  // Projects and labels.
  'project-create': { scenario: 'Проект: создать' },
  'project-rename': { scenario: 'Проект: переименовать' },
  'project-color': { scenario: 'Проект: цвет' },
  'project-archive': { scenario: 'Проект: архив' },
  'project-restore': { scenario: ['Проект: архив', 'Проект: восстановить'], between: 'В архив' },
  'label-create': { scenario: 'Метка: создать' },
  'label-taken': { scenario: 'Метка: название занято' },
  'label-rename': { scenario: 'Метка: переименовать' },
  'label-delete': { scenario: 'Метка: удалить' },
  'catalog-many': { scenario: 'Проекты и метки сразу' },
  // The repeat of a series.
  repeat: { scenario: 'Повтор: новое правило' },
  'repeat-new': { scenario: 'Повтор: сделать серией' },
  'repeat-end': { scenario: 'Повтор: конец серии' },
  // The time tools.
  'timer-start': { scenario: 'Инструмент: начать' },
  'timer-free': { scenario: 'Инструмент: без задачи' },
  'timer-started': { clock: true, scenario: 'Инструмент: начать', press: 'Начать' },
  'timer-pause': { clock: true, scenario: ['Инструмент: начать', 'Инструмент: пауза'], between: 'Начать' },
  'timer-resume': { clock: true, scenario: ['Инструмент: начать', 'Инструмент: пауза', 'Инструмент: продолжить'], between: ['Начать', 'Поставить на паузу'] },
  'timer-stop': { clock: true, scenario: ['Инструмент: начать', 'Инструмент: остановить'], between: 'Начать' },
  'timer-stopped': { clock: true, scenario: ['Инструмент: начать', 'Инструмент: остановить'], between: 'Начать', press: 'Остановить' },
  'timer-busy': { clock: true, scenario: ['Инструмент: начать', 'Инструмент: начать другой'], between: 'Начать' },
  // The session ended elsewhere while the card waited.
  'timer-gone': { clock: true, scenario: ['Инструмент: начать', 'Инструмент: пауза'], between: 'Начать', press: 'Стоп' },
  // The settings.
  'change-settings': { scenario: 'Настройки' },
  // #390: «Пожаловаться» under an answer.
  'complaint-entry': { scenario: 'Поиск по смыслу' },
  complaint: { scenario: 'Поиск по смыслу', press: 'Пожаловаться' },
  // The menu of the reasons, on the Mac only.
  'complaint-reasons': {
    scenario: 'Поиск по смыслу',
    press: 'Пожаловаться',
    steps: async ({ page, settle }) => (await page.getByRole('combobox', { name: 'Что не так с ответом?' }).click(), await settle()),
  },
  'complaint-filled': { scenario: 'Поиск по смыслу', press: 'Пожаловаться', steps: fillComplaint },
  'complaint-sending': { clock: true, scenario: 'Поиск по смыслу', press: 'Пожаловаться', steps: (actions) => sendComplaint(actions, 0) },
  'complaint-thanks': { clock: true, scenario: 'Поиск по смыслу', press: 'Пожаловаться', steps: (actions) => sendComplaint(actions) },
  'complaint-sent': {
    clock: true,
    scenario: 'Поиск по смыслу',
    press: 'Пожаловаться',
    steps: async (actions) => (await sendComplaint(actions), await actions.press('Готово')),
  },
  // Without the network a past chat is still open.
  'complaint-offline': {
    clock: true,
    state: 'Нет сети',
    steps: async (actions) => {
      await actions.press('Прошлые чаты')
      await actions.page.locator('.as-chat').first().click()
      await actions.settle()
      await actions.press('Пожаловаться')
      await sendComplaint(actions)
    },
  },
  // Without the consent as well: nothing goes to the model.
  'complaint-history-off': {
    steps: async (actions) => (await pastChatWithoutConsent(actions), await actions.press('Пожаловаться')),
  },
}

async function fillComplaint({ page, settle, platform }) {
  const reason = 'Неверный или выдуманный'
  if (platform) await page.getByRole('radio', { name: reason }).click()
  else {
    await page.getByRole('combobox', { name: 'Что не так с ответом?' }).click()
    await settle()
    await page.getByRole('option', { name: reason }).click()
  }
  await page.getByLabel('Комментарий').fill('Полис заканчивается не 12, а 21 декабря')
  await settle()
}
async function sendComplaint(actions, wait = 1600) {
  await fillComplaint(actions)
  await actions.press('Отправить')
  await actions.tick(wait)
}
async function pastChatWithoutConsent(actions) {
  const { page, press, settle, platform } = actions
  await assistantSettings(actions)
  // «Отмена» closes the dialog of the settings, which the phone does not have.
  for (const name of ['Отключить…', 'Отключить', platform ? 'Ассистент' : 'Отмена', 'Прошлые чаты']) await press(name)
  await page.locator('.as-chat').first().click()
  await settle()
}

async function assistantSettings({ page, press, settle, platform }, account = 'Аккаунт') {
  if (platform) {
    // Whoever may not use the Assistant has no chat to close.
    if (await page.getByRole('button', { name: 'Закрыть Ассистента' }).count()) await press('Закрыть Ассистента')
    await press('Ещё')
    await press('Настройки')
    // The section is the last one of the page.
    await page.locator('.phone-assistant').scrollIntoViewIfNeeded()
    return settle()
  }
  await press(account)
  // The account opens a dialog, a guest has a menu.
  await page.getByRole('button', { name: 'Настройки…' }).or(page.getByRole('menuitem', { name: 'Настройки…' })).click()
  await settle()
}

// What only the phone has.
const phoneAssistantShots = {
  // The way in: the bar at the bottom.
  entry: { steps: ({ press }) => press('Закрыть Ассистента') },
  // The way in from an open task, and the chat that sees it.
  details: { steps: async (actions) => (await actions.press('Закрыть Ассистента'), await openPhoneTask(actions)) },
  'details-chat': {
    steps: async (actions) => (await actions.press('Закрыть Ассистента'), await openPhoneTask(actions), await actions.press('Спросить Ассистента о задаче')),
  },
}
async function openPhoneTask({ page, settle }) {
  await page.getByRole('button', { name: /^Подготовить первый экран лендинга/ }).filter({ visible: true }).first().click()
  await settle()
}
// The settings, the past chats and the rest are the shots of the Mac but for its narrow window and the session
// that ends while its card waits: «Стоп» is not on the screen of the chat, and the menu of the reasons, which the
// phone lists in its sheet.
const assistantPlatforms = {
  mac: { file: 'assistant-prototype-mac.html', shots: assistantShots },
  ios: {
    file: 'assistant-prototype-iphone.html',
    phone: phones.ios,
    shots: {
      ...Object.fromEntries(Object.entries(assistantShots).filter(([id]) => !['narrow-create', 'timer-gone', 'complaint-reasons'].includes(id))),
      ...phoneAssistantShots,
    },
  },
  android: {
    file: 'assistant-prototype-android.html',
    phone: phones.android,
    shots: {
      ...Object.fromEntries([...['empty', 'create', 'history', 'settings-on', 'timer-started'], ...Object.keys(assistantShots).filter((id) => id.startsWith('complaint') && id !== 'complaint-reasons')].map((id) => [id, assistantShots[id]])),
      ...phoneAssistantShots,
    },
  },
}
const assistant = (theme) => assistantOf('mac', theme)
async function assistantOf(platform, theme) {
  const { file, phone, shots } = assistantPlatforms[platform]
  const shoot = ([id, { scenario = [], state, press: last, between = [], steps, clock, size = phone?.size ?? [1440, 900] }]) =>
    capture({
      file: join(prototype, file),
      platform: phone && platform,
      query: `?variant=A&theme=${theme}`,
      size,
      theme,
      clock,
      scale: phone ? 2 : 1,
      out: join(process.env.CAPTURE_OUT ?? join(here, 'assistant'), `${platform}-${theme}-${id}.png`),
      steps: async (actions) => {
        const { page, settle, shot } = actions
        const bar = page.getByRole('toolbar', { name: 'Управление прототипом' })
        const press = async (name) => (await page.getByRole('button', { name, exact: true }).last().click(), await settle())
        const choose = async (menu, name) => {
          await bar.getByRole('button', { name: menu }).click()
          await page.getByRole('menuitem', { name, exact: true }).click()
          await settle()
        }
        if (clock) await actions.freeze()
        if (state) await choose('Обычная работа', state)
        const messages = [scenario].flat()
        for (const [at, name] of messages.entries()) {
          await choose('Сценарий', name)
          if (clock) await actions.tick(5_000)
          await page.getByRole('button', { name: 'Остановить', exact: true }).and(page.locator('.as-composer button')).waitFor({ state: 'detached' })
          const answer = at < messages.length - 1 ? [between].flat()[at] : last
          if (answer) await press(answer)
        }
        await steps?.({ ...actions, press })
        await page.addStyleTag({ content: '.as-switcher { display: none !important }' })
        await page.evaluate(() => document.activeElement?.blur())
        await page.mouse.move(0, 0)
        await settle()
        await shot()
      },
    })
  for (const id of only) if (!shots[id]) throw new Error(`Unknown reference ${id} of «Ассистент»`)
  const all = Object.entries(shots).filter(([id]) => !only.length || only.includes(id))
  for (let at = 0; at < all.length; at += 4) await Promise.all(all.slice(at, at + 4).map(shoot))
}

const sets = {
  ...{ today, mvp, assistant },
  'assistant-ios': (theme) => assistantOf('ios', theme),
  'assistant-android': (theme) => assistantOf('android', theme),
}
try {
  for (const name of set ? [set] : Object.keys(sets)) {
    if (!sets[name]) throw new Error(`Unknown set ${name}; use ${Object.keys(sets).join(' or ')}`)
    for (const theme of process.env.CAPTURE_THEMES?.split(',') ?? ['light', 'dark']) await sets[name](theme)
  }
} finally {
  await browser.close()
  rmSync(build, { recursive: true, force: true })
}
