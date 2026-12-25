// Compares the renderer of this checkout with the one of another commit: the same steps in both, over the
// same tasks in memory, in a browser without a window. A step is the same if the text, the selection, the
// focus, the messages and the commands to main are; the components it has drawn are counted beside.
//
//   mise run desktop:compare [--base <commit>] [--tasks 300,1000] [--top <step>,<step>] [--shots]
//
// The commit is by default where the branch left `origin/main`. Fails if a step differs or has drawn more.
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { parseArgs } from 'node:util'

import tailwindcss from '@tailwindcss/vite'
import { chromium } from '@playwright/test'

import { stepsOf, stepsWithoutSpace } from './compare-renderers/steps.mjs'

// Vite comes with electron-vite, by the version of the app.
const { build, preview } = await import(createRequire(import.meta.url).resolve('vite'))

const { values: options } = parseArgs({
  options: {
    base: { type: 'string' },
    tasks: { type: 'string', default: '300' },
    top: { type: 'string' },
    shots: { type: 'boolean', default: false },
  },
})
const desktop = dirname(import.meta.dirname)
const repository = join(desktop, '../../..')
const frontend = join(repository, 'frontend')
const results = join(desktop, 'test-results/compare')
const git = (...args) => execFileSync('git', args, { cwd: repository, encoding: 'utf8' }).trim()
const base = git('rev-parse', options.base ?? git('merge-base', 'origin/main', 'HEAD'))
mkdirSync(results, { recursive: true })

/** The packages of the workspace that have dependencies, by their paths in `frontend`. */
const members = [
  '',
  'apps/desktop',
  ...readdirSync(join(frontend, 'packages')).map((name) => `packages/${name}`),
]

/**
 * The frontend of `base` with the installed dependencies of this checkout and its own workspace packages.
 * Outside the repository, where Tailwind would take it for ignored.
 */
function checkOutBase() {
  const root = join(tmpdir(), 'steady-compare', base)
  if (existsSync(join(root, 'ready'))) return join(root, 'frontend')
  mkdirSync(root, { recursive: true })
  // The design tokens come from the prototype.
  const sources = ['frontend', 'design/steady-focus/shadcn-prototype/src']
  const archive = execFileSync('git', ['archive', base, ...sources], {
    ...{ cwd: repository, maxBuffer: 1 << 30 },
  })
  spawnSync('tar', ['-x', '-C', root], { input: archive })
  for (const member of members) {
    const installed = join(frontend, member, 'node_modules')
    if (!existsSync(installed) || !existsSync(join(root, 'frontend', member))) continue
    const own = join(root, 'frontend', member, 'node_modules')
    for (const name of readdirSync(installed)) {
      if (name.startsWith('.')) continue
      const packages = name.startsWith('@')
        ? readdirSync(join(installed, name)).map((inner) => join(name, inner))
        : [name]
      for (const one of packages) {
        const target = realpathSync(join(installed, one))
        const inWorkspace = relative(frontend, target)
        const isOwn = !inWorkspace.startsWith('..') && !inWorkspace.startsWith('node_modules')
        mkdirSync(dirname(join(own, one)), { recursive: true })
        symlinkSync(isOwn ? join(root, 'frontend', inWorkspace) : target, join(own, one))
      }
    }
  }
  mkdirSync(join(root, 'ready'))
  return join(root, 'frontend')
}

/** Builds the renderer of `root` for production, but with the hook that counts its renders. */
async function serve(name, root) {
  const app = join(root, 'apps/desktop/src/renderer')
  const outDir = join(results, name)
  const common = { configFile: false, root: app, logLevel: 'error' }
  // The base is the same as long as its commit is.
  const isBuilt = name !== 'now' && existsSync(join(outDir, 'index.html'))
  if (!isBuilt)
    await build({
      ...common,
      plugins: [tailwindcss()],
      build: { outDir, emptyOutDir: true, minify: false },
      resolve: {
        alias: [
          {
            find: /^react-dom\/client$/,
            replacement: join(desktop, 'node_modules/react-dom/profiling.js'),
          },
          { find: '@', replacement: join(app, 'src') },
        ],
      },
    })
  const server = await preview({
    ...common,
    build: { outDir },
    preview: { port: 0, host: '127.0.0.1' },
  })
  return `http://127.0.0.1:${server.httpServer.address().port}`
}

/** What the user has before them, in lines to compare. */
function readWindow() {
  const text = (selector, most = 900) =>
    document.querySelector(selector)?.innerText.replace(/\s+/g, ' ').slice(0, most) ?? '–'
  const list = document.querySelector('.task-list')
  const focused = document.activeElement
  const field = document.querySelector('[data-inspector] textarea, [data-inspector] input')
  const messages = document.querySelectorAll('[role=alert], .app-notice, [role=dialog]')
  const named = (element) =>
    element.getAttribute('aria-label') ?? element.innerText?.slice(0, 40).replace(/\s+/g, ' ')
  return [
    'Боковая панель: ' + text('.sidebar'),
    'Страница: ' +
      (list ? `${list.querySelectorAll('.task-row').length} строк, ` : '') +
      text('main'),
    'Выбрана: ' +
      [...document.querySelectorAll('[data-selected]')].map(({ dataset }) => dataset.taskId).join(),
    'Детали: ' + [field?.value ?? '', text('[data-inspector]')].join(' '),
    'Строка: ' + (document.querySelector('.quick-add input')?.value ?? '–'),
    'Фокус: ' +
      (named(focused) || focused.tagName) +
      ' ' +
      (focused.closest('[data-task-id]')?.dataset.taskId ?? ''),
    'Сообщения: ' + [...messages].map((one) => one.innerText.replace(/\s+/g, ' ')).join(' | '),
  ]
}

/** Waits until the page has not changed for a while: a long list takes longer to draw. */
function settled() {
  const [quiet, atMost] = [150, 4000]
  return new Promise((resolve) => {
    const done = () => {
      observer.disconnect()
      clearTimeout(limit)
      resolve()
    }
    let timer = setTimeout(done, quiet)
    const limit = setTimeout(done, atMost)
    const observer = new MutationObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(done, quiet)
    })
    observer.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    })
  })
}

const pageScripts = ['count-renders.js', 'fake-main.js'].map((name) =>
  readFileSync(join(import.meta.dirname, 'compare-renderers', name), 'utf8'),
)

/** Goes through the steps in one renderer. */
async function run(browser, { name, address, size, noSpace }) {
  const page = await browser.newPage({
    ...{ viewport: { width: 1400, height: 1000 }, bypassCSP: true, reducedMotion: 'reduce' },
  })
  const errors = []
  page.on('pageerror', ({ message }) => errors.push(message.slice(0, 400)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 400))
  })
  page.setDefaultTimeout(4000)
  const setup = `window.__size = ${size}; window.__noSpace = ${noSpace};`
  await page.addInitScript([setup, ...pageScripts].join('\n'))
  await page.goto(address)
  await page.waitForSelector(noSpace ? '.sidebar-nav' : '[data-task-id]').catch((error) => {
    throw new Error([`Окно (${name}) не открылось.`, ...errors].join('\n'), { cause: error })
  })
  await page.evaluate(settled)
  const steps = []
  for (const [title, act] of Object.entries((noSpace ? stepsWithoutSpace : stepsOf)(page))) {
    await page.evaluate(() => {
      window.__takeRenders()
      window.__main.calls.length = 0
    })
    let failure = null
    try {
      await act()
    } catch (error) {
      failure = error.message.split('\n').slice(0, 3).join(' ')
    }
    await page.evaluate(settled)
    const renders = await page.evaluate(() => window.__takeRenders())
    const lines = await page.evaluate(readWindow)
    const calls = await page.evaluate(() => window.__main.calls.join('; '))
    steps.push({ title, renders, failure, lines: [...lines, 'Вызовы: ' + calls] })
    if (options.shots)
      await page.screenshot({
        path: join(results, `${name}-${size}-${steps.length} ${title}.png`),
      })
  }
  await page.close()
  return { steps, errors }
}

/** Where two lines part, with a little before it. */
function difference(before, after) {
  let at = 0
  while (at < before.length && before[at] === after[at]) at += 1
  const from = Math.max(0, at - 40)
  return [before, after].map((line) => (from > 0 ? '…' : '') + line.slice(from, from + 220))
}

const [addressBefore, addressNow] = await Promise.all([
  serve(`base-${base.slice(0, 8)}`, checkOutBase()),
  serve('now', frontend),
])
const browser = await chromium.launch()
const places = [
  ...options.tasks.split(',').map((size) => ({ size: Number(size), noSpace: false })),
  { size: 10, noSpace: true },
]
/** The same renderer draws a little more or less from run to run, by what comes together. */
const noise = 1.05
let bad = 0
const compared = await Promise.all(
  places.map((place) =>
    Promise.all([
      run(browser, { name: 'base', address: addressBefore, ...place }),
      run(browser, { name: 'now', address: addressNow, ...place }),
    ]),
  ),
)
compared.forEach(([before, now], index) => {
  const { size, noSpace } = places[index]
  console.log(noSpace ? '\nБез пространства' : `\n${size} задач`)
  let same = 0
  now.steps.forEach((step, at) => {
    const old = before.steps[at]
    const lines = step.lines.filter((line, number) => line !== old.lines[number])
    const drawsMore = step.renders.total > old.renders.total * noise
    const isSame = lines.length === 0 && step.failure === null && old.failure === null
    if (isSame) same += 1
    if (!isSame || drawsMore) bad += 1
    console.log(
      ...[isSame ? ' ' : '≠', step.title.padEnd(38), String(old.renders.total).padStart(6)],
      ...['→', String(step.renders.total).padStart(6), drawsMore ? 'больше' : ''],
    )
    if (old.failure) console.log('     было не пройдено: ' + old.failure)
    if (step.failure) console.log('     не пройдено: ' + step.failure)
    step.lines.forEach((line, number) => {
      if (line === old.lines[number]) return
      const [was, is] = difference(old.lines[number], line)
      console.log(`     было  ${was}\n     стало ${is}`)
    })
    if (options.top?.split(',').includes(step.title))
      for (const [name, { counts }] of [
        ['было', old.renders],
        ['стало', step.renders],
      ])
        console.log(
          `     ${name}: ` +
            Object.entries(counts)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 200)
              .map((entry) => entry.join(' '))
              .join(', '),
        )
  })
  console.log(`Совпало ${same} из ${now.steps.length}`)
  if (before.errors.length + now.errors.length > 0) {
    bad += now.errors.length
    console.log('Ошибки страницы, было:', before.errors, 'стало:', now.errors)
  }
})
await browser.close()
process.exit(bad > 0 ? 1 : 0)
