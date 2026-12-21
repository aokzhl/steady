// Captures the Today references that UI tickets attach: the approved variant A prototype on
// Mac, iPhone and Android, in the light and dark theme.
//
//   node design/steady-focus/references/capture.mjs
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
const out = join(here, 'today')
const { chromium } = createRequire(join(root, 'frontend/apps/desktop/package.json'))('@playwright/test')

const task = 'Подготовить первый экран лендинга'
const build = mkdtempSync(join(tmpdir(), 'steady-prototype-'))
execFileSync('npx', ['vite', 'build', '--outDir', build, '--emptyOutDir', '--logLevel', 'error'], {
  cwd: prototype,
  stdio: 'inherit',
})
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
async function capture(platform, file, [width, height], theme, scale, steps) {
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
  await steps({
    page,
    click: async (name) => (await button(name).click(), settle()),
    escape: async () => (await page.keyboard.press('Escape'), settle()),
    shot: async (name) => {
      await applyTheme()
      await page.waitForTimeout(150)
      await page.screenshot({ path: join(out, `${platform}-${theme}-${name}.png`) })
    },
  })
  await page.close()
}

async function phone({ page, click, escape, shot }) {
  await click('Списки и проекты')
  await page.getByRole('navigation', { name: 'Списки' }).getByRole('button', { name: /^Сегодня/ }).click()
  await page.waitForTimeout(450)
  await shot('1-list')
  await click('Инструменты времени: ' + task)
  await shot('2-tools-menu')
  await escape()
  await click(new RegExp('^' + task))
  await shot('3-details')
  await click(/^Расписание/)
  await shot('4-schedule')
}

async function mac({ click, escape, shot }) {
  await click(/^Сегодня\s*\d+$/)
  await click(new RegExp('^' + task))
  await shot('1-list-details')
  await click('Инструменты времени: ' + task)
  await shot('2-tools-menu')
  await escape()
  await click(/^Расписание/)
  await shot('3-schedule')
}

try {
  for (const theme of ['light', 'dark']) {
    await capture('ios', join(prototype, 'steady-ios.html'), [402, 874], theme, 2, phone)
    await capture('android', join(prototype, 'steady-android.html'), [412, 915], theme, 2, phone)
    await capture('mac', join(build, 'index.html'), [1440, 900], theme, 1, mac)
  }
} finally {
  await browser.close()
  rmSync(build, { recursive: true, force: true })
}
