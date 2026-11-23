// Node 24+. Run with: node scripts/check-examples.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const sources = new Map()
const examples = [
  ['../SKILL.md', 'modules/focus/'],
  ['../references/module-internals.md', 'modules/cart/'],
  ['../examples/cart-quantity.md', 'modules/cart/'],
  ['../examples/booking-queries.md', 'modules/booking/'],
  ['../examples/panel-reads.md', 'modules/booking/model/'],
  ['../examples/focus-session.md', 'pages/workspace/'],
]
for (const [file, directory] of examples) {
  const doc = readFileSync(new URL(file, import.meta.url), 'utf8')
  for (const [, code] of doc.matchAll(/^```ts\r?\n([\s\S]*?)^```\s*$/gm)) {
    // A single fence may present several files. Each starts with its path in a comment.
    const parts = code.split(/^\/\/ ((?:modules|pages)\/(?:[\w-]+\/)*[\w-]+\.ts)\r?$/gm)
    for (let index = 1; index < parts.length; index += 2) {
      if (!parts[index].startsWith(directory)) continue
      const url = 'example:/' + parts[index]
      assert.ok(!sources.has(url), 'Duplicate example file: ' + url)
      sources.set(url, parts[index + 1])
    }
  }
}

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('example:/')) return { url: specifier, shortCircuit: true }
    if (context.parentURL?.startsWith('example:/') && specifier.startsWith('.')) {
      const url = new URL(specifier, context.parentURL).href
      return { url: url.endsWith('.ts') ? url : url + '.ts', shortCircuit: true }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.startsWith('example:/')) return next(url, context)
    assert.ok(sources.has(url), 'Missing example file: ' + url)
    return { format: 'module-typescript', source: sources.get(url), shortCircuit: true }
  },
})

const { createFocus } = await import('example:/modules/focus/create-focus.ts')
const { itemCount } = await import('example:/modules/cart/index.ts')
const { createBookingQueries } = await import('example:/modules/booking/index.ts')
const { createCartLine } = await import('example:/modules/cart/model/cart-line.ts')
const { createChangeQuantity } = await import('example:/modules/cart/service/change-quantity.ts')
const { createQuantityWriter, WriteOutcomeUnknown } = await import('example:/modules/cart/api/write-quantity.ts')
const { submitField } = await import('example:/modules/cart/ui/quantity-field.ts')
const { createRoomLoader } = await import('example:/modules/booking/model/room-loader.ts')
const { createFocusAction } = await import('example:/pages/workspace/create-focus-action.ts')
hooks.deregister()

test('a second focus request preserves the active task until its session finishes', () => {
  const focus = createFocus()
  assert.equal(focus.start('task-a'), 'started')
  assert.equal(focus.start('task-b'), 'already-active')
  assert.equal(focus.currentTask(), 'task-a')
  focus.finish()
  assert.equal(focus.start('task-b'), 'started')
  assert.equal(focus.currentTask(), 'task-b')
})

test('the public cart counter counts all units across cart lines', () => {
  assert.equal(itemCount([{ quantity: 2 }, { quantity: 1 }]), 3)
  assert.equal(itemCount([]), 0)
})

function createLine(send) {
  const change = createChangeQuantity(createQuantityWriter(send))
  return createCartLine('mug', { quantity: 2, revision: 10 }, change)
}

function openForm(draft) {
  return {
    draft, baseRevision: 10, pending: false, needsReview: false, closed: false, errors: [],
    isOpen() { return !this.closed },
    close() { this.closed = true },
    showError(message) { this.errors.push(message) },
  }
}

test('out-of-order acknowledgements keep the latest quantity and preserve the older draft', async () => {
  const writes = new Map()
  const line = createLine((_item, quantity) => {
    const reply = Promise.withResolvers()
    writes.set(quantity, reply)
    return reply.promise
  })
  const first = openForm('3')
  const second = openForm('4')
  const firstSave = submitField(line, first, assert.fail)
  const secondSave = submitField(line, second, assert.fail)
  writes.get(4).resolve({ status: 'updated', confirmed_quantity: 4, revision: 12 })
  await secondSave
  writes.get(3).resolve({ status: 'updated', confirmed_quantity: 3, revision: 11 })
  await firstSave
  assert.deepEqual(line.current, { quantity: 4, revision: 12 })
  assert.equal(second.closed, true)
  assert.equal(first.closed, false)
  assert.equal(first.draft, '3')
  assert.equal(first.needsReview, true)
})

test('two mounted panels observe accepted snapshots; closing one releases its subscription', async () => {
  const line = createLine(async () => ({ status: 'updated', confirmed_quantity: 4, revision: 12 }))
  function mountPanel() {
    const seen = []
    const render = () => seen.push(line.current.quantity)
    const close = line.subscribe(render)
    render()
    return { seen, close }
  }
  const first = mountPanel()
  const second = mountPanel()
  await line.save(4)
  const confirmed = line.current
  line.accept({ quantity: 3, revision: 11 })
  line.accept({ quantity: 4, revision: 12 })
  assert.equal(line.current, confirmed)
  first.close()
  first.close()
  line.accept({ quantity: 5, revision: 13 })
  assert.deepEqual(first.seen, [2, 4])
  assert.deepEqual(second.seen, [2, 4, 5])
  second.close()
})

test('a broken panel cannot turn a confirmed write into a failed command', async () => {
  const reported = []
  const healthyView = []
  const change = createChangeQuantity(createQuantityWriter(async () => (
    { status: 'updated', confirmed_quantity: 3, revision: 11 }
  )))
  const line = createCartLine('mug', { quantity: 2, revision: 10 }, change, error => reported.push(error))
  const defect = new Error('render failed')
  const closeBroken = line.subscribe(() => { throw defect })
  const closeHealthy = line.subscribe(() => healthyView.push(line.current.quantity))
  const result = await line.save(3)
  assert.equal(result.kind, 'saved')
  assert.deepEqual(reported, [defect])
  assert.deepEqual(healthyView, [3])
  closeBroken()
  closeHealthy()
})

test('domain refusal, unknown write outcome and unexpected failure reach their own handlers', async () => {
  const unknown = new WriteOutcomeUnknown()
  const defect = new Error('invalid response')
  for (const outcome of [{ status: 'stock_exceeded' }, unknown, defect]) {
    const line = createLine(async () => {
      if (outcome instanceof Error) throw outcome
      return outcome
    })
    const form = openForm('5')
    const reported = []
    await submitField(line, form, error => reported.push(error))
    assert.equal(form.pending, false)
    assert.equal(form.draft, '5')
    assert.equal(form.closed, false)
    assert.equal(form.errors.length, 1)
    assert.equal(form.needsReview, outcome instanceof Error)
    assert.deepEqual(reported, outcome === defect ? [defect] : [])
  }
})

test('a late response from account A cannot populate a query belonging to B', async () => {
  const delayed = Promise.withResolvers()
  let callsA = 0
  const accountA = createBookingQueries(() => {
    callsA += 1
    return delayed.promise
  })
  const selection = { roomId: 'room-1', day: '2026-11-22' }
  const signal = new AbortController().signal
  const queryA = accountA.slots(selection)
  const pendingA = queryA.load(signal)
  accountA.dispose()

  const accountB = createBookingQueries(async () => [{ slot_id: 'B', starts_at_ms: 1 }])
  const queryB = accountB.slots(selection)
  assert.notDeepEqual(queryA.key, queryB.key)
  assert.deepEqual(queryB.key, accountB.slots({ ...selection }).key)
  assert.deepEqual(await queryB.load(signal), [{ id: 'B', startsAtMs: 1 }])
  delayed.resolve([{ slot_id: 'A', starts_at_ms: 1 }])
  await assert.rejects(pendingA, { name: 'AbortError' })
  await assert.rejects(queryA.load(signal), { name: 'AbortError' })
  assert.equal(callsA, 1)
})

test('closing a panel prevents queued selections from starting another read', async () => {
  const first = Promise.withResolvers()
  const reads = []
  const view = []
  const panel = createRoomLoader((room, signal) => {
    reads.push({ room, signal })
    return first.promise
  }, value => view.push(value), error => view.push(error))
  const pending = panel.select('A')
  panel.dispose()
  panel.dispose()
  const queued = panel.select('B')
  first.resolve('late A')
  await Promise.all([pending, queued])
  assert.deepEqual(reads.map(read => read.room), ['A'])
  assert.equal(reads[0].signal.aborted, true)
  assert.deepEqual(view, [])
})

test('only the current room can show data or an error', async () => {
  const requests = new Map()
  const shown = []
  const errors = []
  const panel = createRoomLoader(room => {
    const reply = Promise.withResolvers()
    requests.set(room, reply)
    return reply.promise
  }, value => shown.push(value), error => errors.push(error))
  const first = panel.select('A')
  const second = panel.select('B')
  requests.get('B').resolve('available in B')
  await second
  requests.get('A').reject(new Error('obsolete failure'))
  await first
  const last = panel.select('C')
  const error = new Error('C unavailable')
  requests.get('C').reject(error)
  await last
  assert.deepEqual(shown, ['available in B'])
  assert.deepEqual(errors, [error])
})

test('an abort listener can close the panel during a change of room', async () => {
  const reply = Promise.withResolvers()
  const reads = []
  const panel = createRoomLoader((room, signal) => {
    reads.push(room)
    signal.addEventListener('abort', () => panel.dispose(), { once: true })
    return reply.promise
  }, assert.fail, assert.fail)
  const first = panel.select('A')
  const second = panel.select('B')
  reply.resolve('late A')
  await Promise.all([first, second])
  assert.deepEqual(reads, ['A'])
})

test('a navigation or login change retires only the UI response to a focus command', async t => {
  for (const leave of ['stay', 'change route', 'sign out']) {
    for (const outcome of ['success', 'refusal', 'error']) {
      await t.test(leave + ' / ' + outcome, async () => {
        const route = new AbortController()
        const login = new AbortController()
        const reply = Promise.withResolvers()
        const calls = []
        const completed = []
        const events = []
        const reported = []
        const action = createFocusAction(route.signal, {
          lifetime: login.signal,
          tools: {
            async start(command) {
              calls.push(command)
              const result = await reply.promise
              if (result.ok) completed.push(command.occurrenceId)
              return result
            },
          },
          reportError: error => reported.push(error),
        }, {
          openFocus: () => events.push('open'),
          showRefusal: reason => events.push(reason),
          showError: error => events.push(error),
        })

        const pending = action('task-A')
        if (leave === 'change route') route.abort()
        if (leave === 'sign out') login.abort()
        const staleTap = leave === 'stay' ? undefined : action('obsolete tap')
        const error = new Error('start failed')
        if (outcome === 'success') reply.resolve({ ok: true })
        if (outcome === 'refusal') reply.resolve({ ok: false, reason: 'already-active' })
        if (outcome === 'error') reply.reject(error)
        await Promise.all([pending, staleTap])

        const expectedEvent = { success: 'open', refusal: 'already-active', error }
        assert.deepEqual(events, leave === 'stay' ? [expectedEvent[outcome]] : [])
        assert.deepEqual(reported, outcome === 'error' ? [error] : [])
        assert.deepEqual(calls, [{ mode: 'stopwatch', occurrenceId: 'task-A' }])
        assert.deepEqual(completed, outcome === 'success' ? ['task-A'] : [])
      })
    }
  }
})

test('returning to the same account and address creates a fresh action', async () => {
  const oldReply = Promise.withResolvers()
  const opened = []
  const activeRoute = new AbortController()
  function bind(accountId, lifetime, start) {
    return createFocusAction(activeRoute.signal, {
      lifetime, tools: { start }, reportError: assert.fail,
    }, {
      openFocus: () => opened.push(accountId),
      showRefusal: assert.fail, showError: assert.fail,
    })
  }
  const firstA = new AbortController()
  const pending = bind('A', firstA.signal, () => oldReply.promise)('task-1')
  firstA.abort()
  const loginB = new AbortController()
  await bind('B', loginB.signal, async () => ({ ok: true }))('task-2')
  loginB.abort()
  const secondA = new AbortController()
  await bind('A', secondA.signal, async () => ({ ok: true }))('task-3')
  oldReply.resolve({ ok: true })
  await pending
  assert.deepEqual(opened, ['B', 'A'])
})
