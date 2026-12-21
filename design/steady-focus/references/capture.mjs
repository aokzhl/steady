// Captures the references that UI tickets attach: the approved variant A prototype in the light and
// dark theme.
//
//   node design/steady-focus/references/capture.mjs              # every set
//   node design/steady-focus/references/capture.mjs today        # Today on Mac, iPhone and Android
//   node design/steady-focus/references/capture.mjs mvp [id...]  # MVP screens on Mac (#137)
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
async function capture({ file, size: [width, height], theme, scale, out, steps }) {
  mkdirSync(dirname(out), { recursive: true })
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale })
  await page.goto('file://' + file)
  await page.waitForTimeout(800)
  // The prototypes start dark; the phone settings and the Mac sources switch this attribute.
  const applyTheme = () =>
    page.evaluate((value) => {
      document.documentElement.dataset.colorTheme = value
      document.documentElement.classList.toggle('dark', value === 'dark')
    }, theme)
  await applyTheme()
  const button = (name) => page.getByRole('button', { name }).filter({ visible: true }).first()
  const settle = () => page.waitForTimeout(450)
  const reload = async () => (await page.reload(), await page.waitForTimeout(800), applyTheme())
  await steps({
    page,
    settle,
    reload,
    click: async (name) => (await button(name).click(), settle()),
    side: async (name) => (
      await page.getByRole('complementary', { name: 'Списки и проекты' }).getByRole('button', { name }).click(),
      settle()
    ),
    escape: async () => (await page.keyboard.press('Escape'), settle()),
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
  await capture({ ...common, file: join(prototype, 'steady-ios.html'), size: [402, 874], steps: phone('ios') })
  await capture({ ...common, file: join(prototype, 'steady-android.html'), size: [412, 915], steps: phone('android') })
  await capture({ ...common, file: macFile, size: [1440, 900], scale: 1, steps: mac })
}

// MVP screens of #137, one entry per reference id. Each shot opens a new page and starts from the
// demo data; `size` overrides the 1440×900 window.
const mvpShots = {
  // #148
  'mac-tasks-today': async ({ side, click }) => {
    await side(/^Сегодня\s*\d+$/)
    await click(new RegExp('^' + task))
  },
  'mac-tasks-tomorrow': ({ side }) => side(/^Завтра/),
  'mac-tasks-next7': ({ side }) => side(/^Следующие 7 дней/),
  'mac-sidebar-hidden': async ({ side, click }) => {
    await side(/^Сегодня/)
    await click('Скрыть боковую панель')
  },
  'mac-scope-menu': async ({ side, click }) => {
    await side(/^Сегодня/)
    await click('Скрыть боковую панель')
    await click('Списки и проекты')
  },
  // #149
  // Taller than 1440×900, so that the «Входящие» group under the projects is in the reference too.
  'mac-tasks-all': Object.assign(({ side }) => side(/^Все задачи/), { size: [1440, 1120] }),
  'mac-tasks-inbox': ({ side }) => side(/^Входящие/),
  'mac-tasks-done': ({ side }) => side(/^Выполненные/),
  // #150
  'mac-empty-storage': async ({ page, reload, side }) => {
    await page.evaluate((prefix) => {
      localStorage.setItem(prefix + 'tasks', '[]')
      localStorage.setItem(prefix + 'selected', 'null')
    }, storagePrefix)
    await reload()
    await side(/^Сегодня/)
  },
  'mac-empty-list': async ({ page, side, click }) => {
    // «Провести дизайн-ревью» is the only task for tomorrow, 21.11.2026. Deleting it empties the
    // list; a checked task would stay in «Завтра» (Q3 (#136)).
    await side(/^Завтра/)
    await click('Удалить задачу')
    await page.getByRole('status').waitFor({ state: 'detached', timeout: 10_000 })
  },
}

async function mvp(theme) {
  const ids = only.length ? only : Object.keys(mvpShots)
  for (const id of ids) {
    const steps = mvpShots[id]
    if (!steps) throw new Error(`Unknown reference ${id}`)
    const out = join(here, 'mvp', `mac-${theme}-${id.replace(/^mac-/, '')}.png`)
    await capture({
      file: macFile,
      size: steps.size ?? [1440, 900],
      theme,
      scale: 1,
      out,
      steps: async (actions) => {
        await actions.resetStorage()
        await steps(actions)
        // Keep the pointer off the controls so no hover state lands in the reference.
        await actions.page.mouse.move(0, 0)
        await actions.shot()
      },
    })
  }
}

const sets = { today, mvp }
try {
  for (const name of set ? [set] : Object.keys(sets)) {
    if (!sets[name]) throw new Error(`Unknown set ${name}; use ${Object.keys(sets).join(' or ')}`)
    for (const theme of ['light', 'dark']) await sets[name](theme)
  }
} finally {
  await browser.close()
  rmSync(build, { recursive: true, force: true })
}
