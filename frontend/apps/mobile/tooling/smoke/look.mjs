// An app left open on one screen, for work on its layout: Metro watches the code, so an edit shows
// in the app at once, and `mise run mobile:shot` takes the next screenshot in seconds.
//
// mise run mobile:look keeps the queue of heavy checks while it is open. It closes after ten
// minutes without a screenshot, or on `mise run mobile:shot stop`.
import { readFileSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { cache, root, say } from './host.mjs'

const idle = 10 * 60_000
/** The queue lets only one command stay open on this Mac, so one address is enough. */
const socketPath = join(cache, 'look.sock')

/** Follows what Metro sends to the app after an edit, as one more client of its updates. */
function followEdits(bundle) {
  const url = new URL('/hot', bundle)
  url.protocol = 'ws:'
  const socket = new WebSocket(url)
  const edits = { updating: true, count: 0, problem: null }
  socket.addEventListener('open', () =>
    socket.send(JSON.stringify({ type: 'register-entrypoints', entryPoints: [bundle] })),
  )
  socket.addEventListener('message', ({ data }) => {
    const { type, body } = JSON.parse(data)
    if (type === 'update-start') Object.assign(edits, { updating: true, problem: null })
    // Metro also reports files that the app does not use, such as the screenshots.
    if (type === 'update' && body.added.length + body.modified.length + body.deleted.length)
      edits.count++
    if (type === 'error') edits.problem = body.message
    if (type === 'update-done' || type === 'error') edits.updating = false
  })
  return { edits, close: () => socket.close() }
}

/**
 * Takes screenshots until two in a row are the same, so none shows the middle of a fade, and none
 * is the same as `old`. Returns false if the screen has not come to rest: a cursor may blink.
 */
async function settled(device, file, old) {
  const deadline = Date.now() + 10_000
  let previous
  while (Date.now() < deadline) {
    await device.screenshot(file)
    const current = readFileSync(file)
    if (previous?.equals(current) && !old?.equals(current)) return true
    previous = current
    await sleep(500)
  }
  return false
}

/** Answers `mobile:shot` until someone stops it or nobody asks for ten minutes. */
export async function stayOpen({ device, bundle, output, theme: shownTheme }) {
  const { edits, close } = followEdits(bundle)
  let shots = 0
  let shown = 0
  async function shoot({ theme, size }) {
    const file = join(output, `shot-${++shots}.png`)
    let old
    if (theme && theme !== shownTheme) {
      await device.screenshot(file)
      old = readFileSync(file)
      await device.theme(theme)
      shownTheme = theme
    }
    if (size) await device.textSize(size)
    // Metro notices an edit made right before this command.
    await sleep(700)
    while (edits.updating) await sleep(50)
    // Its error covers the app, but the text is quicker to read.
    if (edits.problem) throw new Error(edits.problem)
    // The app gets an edit together with this process and then has to draw it.
    await sleep(300)
    const still = await settled(device, file, old)
    const fresh = edits.count - shown
    shown = edits.count
    const lines = [file, `Правок кода с прошлого снимка: ${fresh}`]
    if (!still) lines.push('Экран так и не замер: проверьте, что на снимке нет середины анимации.')
    return lines.join('\n')
  }
  rmSync(socketPath, { force: true })
  const server = createServer()
  let timer
  await new Promise((done, fail) => {
    const wait = () => {
      clearTimeout(timer)
      timer = setTimeout(done, idle)
    }
    let turn = Promise.resolve()
    server.on('request', async (incoming, response) => {
      let body = ''
      for await (const chunk of incoming) body += chunk
      const order = JSON.parse(body)
      const answer = (status, text) => response.writeHead(status).end(text)
      if (order.root !== root) answer(400, `Экран открыт из другого worktree: ${root}`)
      else if (order.stop) return done(answer(200, 'Закрываю'))
      else {
        turn = turn
          .then(() => shoot(order))
          .then(
            (text) => answer(200, text),
            (error) => answer(400, error.message),
          )
        await turn
      }
      wait()
    })
    server.on('error', fail)
    server.listen(socketPath, () => {
      wait()
      say('экран открыт: правьте код и снимайте его командой mise run mobile:shot')
    })
  }).finally(() => {
    clearTimeout(timer)
    server.close()
    close()
    rmSync(socketPath, { force: true })
  })
}

// mise run mobile:shot [light|dark] [<text size>] | stop
if (process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2)
  const theme = args.find((arg) => ['light', 'dark'].includes(arg))
  const order = {
    root,
    theme,
    stop: args.includes('stop'),
    size: args.find((arg) => arg !== theme),
  }
  const fail = (message) => {
    console.error(message)
    process.exitCode = 1
  }
  const outgoing = request({ socketPath, method: 'POST' }, async (response) => {
    let text = ''
    for await (const chunk of response) text += chunk
    if (response.statusCode === 200) console.log(text)
    else fail(text)
  })
  outgoing.on('error', () => fail('Экран не открыт. Сначала: mise run mobile:look ios <сценарий>'))
  outgoing.end(JSON.stringify(order))
}
