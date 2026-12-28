// Compares the renderer of this checkout with the one of another commit: the same steps in both, over the
// same tasks in memory, in a browser without a window. A step is the same if the text, the selection, the
// focus, the messages and the commands to main are; the components it has drawn are counted beside.
//
//   mise run desktop:compare [--base <commit>] [--tasks 300,1000] [--flow calendar,focus]
//     [--top <step>,<step>] [--text] [--shots]
//
// `--text` tells what each step has changed on the page, to see that a new one does what it is for.
// The commit is by default where the branch left `origin/main`. Fails if a step differs or has drawn more.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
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

import { flows } from './compare-renderers/steps.mjs'

// Vite comes with electron-vite, by the version of the app.
const { build, preview } = await import(createRequire(import.meta.url).resolve('vite'))

const { values: options } = parseArgs({
  options: {
    base: { type: 'string' },
    tasks: { type: 'string', default: '300' },
    flow: { type: 'string' },
    top: { type: 'string' },
    text: { type: 'boolean', default: false },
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
  'apps/mobile',
  ...readdirSync(join(frontend, 'packages')).map((name) => `packages/${name}`),
]

/**
 * The frontend of `base` with the installed dependencies of this checkout and its own workspace packages.
 * Outside the repository, where Tailwind would take it for ignored.
 */
function checkOutBase() {
  // Of this checkout alone: with the dependencies of another one there would be two copies of React.
  const own = createHash('sha256').update(repository).digest('hex').slice(0, 8)
  const root = join(tmpdir(), 'steady-compare', `${own}-${base}`)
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
    // One that this branch has taken away is still there for another client, or the build says it is not.
    const { dependencies, devDependencies } = JSON.parse(
      readFileSync(join(root, 'frontend', member, 'package.json'), 'utf8'),
    )
    for (const name of Object.keys({ ...dependencies, ...devDependencies })) {
      if (existsSync(join(installed, name))) continue
      const other = members
        .map((one) => join(frontend, one, 'node_modules', name))
        .find((path) => existsSync(path))
      if (!other) continue
      mkdirSync(dirname(join(own, name)), { recursive: true })
      symlinkSync(realpathSync(other), join(own, name))
    }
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
        dedupe: ['react', 'react-dom'],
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
    'Календарь: ' +
      [...document.querySelectorAll('[data-day], .calendar-group')]
        .map((place) => {
          const { day, over, refused } = place.dataset
          const tasks = [...place.querySelectorAll('[data-task-id]')].slice(0, 6)
          const ids = tasks.map(
            ({ dataset: { taskId, moved } }) => taskId + (moved === undefined ? '' : '*'),
          )
          const marks = [over && 'над', refused && 'нельзя', ...ids].filter(Boolean)
          return `${day?.slice(5) ?? place.innerText.split('\n')[0]} ${marks.join()}`
        })
        .join(' '),
    'Полка: ' + text('.focus-shelf'),
    'Заголовок: ' + text('.top-actions'),
    'Поля: ' +
      [...document.querySelectorAll('[role=dialog] input, main input')]
        .map((input) => (/checkbox|radio/.test(input.type) ? input.checked : input.value))
        .join(' | '),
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
async function run(browser, { name, address, size, flow }) {
  const page = await browser.newPage({
    ...{ viewport: { width: 1400, height: 1000 }, bypassCSP: true, reducedMotion: 'reduce' },
  })
  const errors = []
  page.on('pageerror', ({ message }) => errors.push(message.slice(0, 400)))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 400))
  })
  page.setDefaultTimeout(4000)
  const { module = 'tasks', shows = '[data-task-id]', stepsOf } = flows[flow]
  const setup = `window.__size = ${size}; window.__flow = '${flow}'; window.__module = '${module}';`
  await page.addInitScript([setup, ...pageScripts].join('\n'))
  await page.goto(address, { timeout: 30_000 })
  await page.waitForSelector(shows).catch((error) => {
    throw new Error([`Окно (${name}) не открылось.`, ...errors].join('\n'), { cause: error })
  })
  await page.evaluate(settled)
  const steps = []
  for (const [title, act] of Object.entries(stepsOf(page))) {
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
        path: join(results, `${name}-${flow}-${size}-${steps.length} ${title}.png`),
      })
  }
  const followed = await page.evaluate(() => window.__main.followed)
  await page.close()
  return { steps, errors, followed }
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
const sizes = options.tasks.split(',').map(Number)
const chosen = options.flow?.split(',') ?? Object.keys(flows)
const places = chosen.flatMap((flow) =>
  (flows[flow].sizes ?? sizes).map((size) => ({ size, flow })),
)
/** The same renderer draws a little more or less from run to run, by what comes together. */
const noise = 1.05
let bad = 0
const drawsMore = (before, now) => now.renders.total > before.renders.total * noise
const runBoth = (place) =>
  Promise.all([
    run(browser, { name: 'base', address: addressBefore, ...place }),
    run(browser, { name: 'now', address: addressNow, ...place }),
  ])
const compared = []
// One flow at a time: with many pages at once a step would wait for the Mac, and not for the renderer.
for (const place of places) {
  const pair = await runBoth(place)
  const [before, now] = pair
  // What comes a moment apart is drawn apart: of several runs the one where it came together counts.
  for (let runs = 1; runs < 4; runs += 1) {
    if (!now.steps.some((step, at) => drawsMore(before.steps[at], step))) break
    const again = await runBoth(place)
    pair.forEach(({ steps }, side) =>
      steps.forEach((step, at) => {
        const { renders } = again[side].steps[at]
        if (renders.total < step.renders.total) step.renders = renders
      }),
    )
  }
  compared.push(pair)
}
compared.forEach(([before, now], index) => {
  const { size, flow } = places[index]
  console.log(`\n${flows[flow].title}, ${size} задач`)
  let same = 0
  now.steps.forEach((step, at) => {
    const old = before.steps[at]
    const lines = step.lines.filter((line, number) => line !== old.lines[number])
    const isSame = lines.length === 0 && step.failure === null && old.failure === null
    if (isSame) same += 1
    if (!isSame || drawsMore(old, step)) bad += 1
    console.log(
      ...[isSame ? ' ' : '≠', step.title.padEnd(38), String(old.renders.total).padStart(6)],
      ...['→', String(step.renders.total).padStart(6), drawsMore(old, step) ? 'больше' : ''],
    )
    if (old.failure) console.log('     было не пройдено: ' + old.failure)
    if (step.failure) console.log('     не пройдено: ' + step.failure)
    step.lines.forEach((line, number) => {
      if (line === old.lines[number]) return
      const [was, is] = difference(old.lines[number], line)
      console.log(`     было  ${was}\n     стало ${is}`)
    })
    if (options.text)
      step.lines.forEach((line, number) => {
        const [was, is] = difference(now.steps[at - 1]?.lines[number] ?? '', line)
        if (was !== is) console.log(`     ${is.startsWith('…') ? line.split(':')[0] : ''}${is}`)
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
  const several = ({ followed }) =>
    Object.entries(followed)
      .filter(([, count]) => count > 1)
      .map(([name, count]) => `${name} ${count}`)
      .join(', ') || 'нет'
  console.log(`Больше одной подписки разом, было: ${several(before)}; стало: ${several(now)}`)
  if (before.errors.length + now.errors.length > 0) {
    bad += now.errors.length
    console.log('Ошибки страницы, было:', before.errors, 'стало:', now.errors)
  }
})
await browser.close()
process.exit(bad > 0 ? 1 : 0)
