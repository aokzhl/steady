import type { CatalogEntry, ProposedChange, TaskValues } from '@steady/task-sync'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AssistantChat, SeenContext, type FunctionCall, type OpenedCall } from './assistant.ts'
import { createService, recording } from './tooling/fake-assistant.ts'

// The cards of the Proposals that change what is there already (#338, #339): what the person leaves out and
// corrects, what is out of date, and a deletion proposed after a note was read.

let stop = () => {}
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  stop()
  vi.useRealTimers()
})
const settled = () => vi.advanceTimersByTimeAsync(0)

const values: TaskValues = {
  ...{ title: '', day: '2026-12-28', time: null, mark: 'open', project: null, priority: null },
  ...{ labels: [], note: null, repeat: null, week: null, subtasks: [] },
}
const cardTask = (task: string, problem: string | null = null) => ({
  ...{ task, title: task, parent: null, before: values, markedAt: null, problem },
})
const moved = (task: string, problem: string | null = null) => {
  const edit = { day: '2027-01-04' }
  return { ...cardTask(task, problem), edit, asked: edit }
}

type Tasks = ReturnType<typeof createService>
/** The answer of the space to the function `name`: the card of `change`, as it is at that moment. */
const proposes = (service: Tasks, name: string, change: () => ProposedChange) =>
  service.functions.readings.set(name, ({ call }: FunctionCall): OpenedCall => {
    const state = service.functions.decisions.get(call) ?? {
      result: null,
      version: 0,
      isTold: true,
    }
    return { kind: 'proposed', change: change(), state }
  })

async function asking(service: Tasks, name: string) {
  let id = 0
  const store = new AssistantChat({
    ...{ api: service.api, chat: null, isAllowed: () => true, onDenied: () => {} },
    ...{ remember: () => {}, context: new SeenContext(() => null), openScreen: () => {} },
    newId: () => `id-${(id += 1)}`,
  })
  stop = store.start()
  await store.open()
  store.send(recording(name).asked)
  const { reply } = service.last()
  service.play(name, 1)
  await settled()
  return { store, card: (call: string) => store.proposal(reply, call)! }
}

test('only what is left chosen is applied, with the corrected day', async () => {
  const service = createService()
  const tasks = [moved('Анкета'), moved('Лекция'), moved('Письмо', 'Задача уже удалена.')]
  proposes(service, 'propose_subtasks', () => ({ kind: 'edit', tasks }))
  const { card } = await asking(service, 'subtasks')
  const proposal = card('call-1')
  expect(proposal.chosen).toHaveLength(2)
  proposal.tasks[0]!.change({ isChosen: false })
  proposal.tasks[1]!.change({ day: null })
  // A double press.
  proposal.apply()
  proposal.apply()
  await settled()
  expect(service.functions.decided).toEqual([
    { kind: 'apply', change: { kind: 'edit', tasks: [{ task: 'Лекция', day: null }] } },
  ])
  expect([proposal.status, proposal.appliedCount]).toEqual(['applied', 1])
})

test('«Обновить» keeps what was left out and corrected, and «Отменить» shows the tasks anew', async () => {
  const service = createService()
  let tasks = [moved('Анкета'), moved('Лекция'), moved('Письмо')]
  proposes(service, 'propose_subtasks', () => ({ kind: 'edit', tasks }))
  const { card } = await asking(service, 'subtasks')
  const proposal = card('call-1')
  proposal.tasks[0]!.change({ isChosen: false })
  proposal.tasks[1]!.change({ day: '2026-12-31' })
  service.functions.goesStale()
  proposal.apply()
  await settled()
  expect([proposal.status, proposal.canApply]).toEqual(['stale', false])

  tasks = [moved('Анкета'), moved('Лекция'), moved('Письмо', 'Задача уже удалена.')]
  proposal.refresh()
  await settled()
  expect(proposal.status).toBe('pending')
  expect(proposal.chosen).toEqual([proposal.tasks[1]])
  proposal.apply()
  await settled()
  expect(service.functions.decided.at(-1)).toMatchObject({
    change: { tasks: [{ task: 'Лекция', day: '2026-12-31' }] },
  })
  tasks = [moved('Анкета'), moved('Лекция'), moved('Письмо')]
  proposal.undo()
  await settled()
  expect(proposal.status).toBe('pending')
  expect(proposal.tasks.map(({ isChosen }) => isChosen)).toEqual([false, true, true])
})

test('after a restart «Отменить» does not choose what was left out before', async () => {
  const service = createService()
  const { decisions } = service.functions
  const result = { status: 'applied' as const, changed: [{ id: 'Лекция', title: 'Лекция' }] }
  decisions.set('call-1', { id: 'call-1', result, version: 1, isTold: false })
  proposes(service, 'propose_subtasks', () => ({
    kind: 'edit',
    tasks: decisions.get('call-1')!.result ? [moved('Лекция')] : [moved('Анкета'), moved('Лекция')],
  }))
  const { card } = await asking(service, 'subtasks')
  const proposal = card('call-1')
  expect([proposal.status, proposal.appliedCount]).toEqual(['applied', 1])
  proposal.undo()
  await settled()
  expect(proposal.tasks.map(({ task, isChosen }) => [task.task, isChosen])).toEqual([
    ['Анкета', false],
    ['Лекция', true],
  ])
})

test('subtasks are added under the names the person gives them', async () => {
  const service = createService()
  const titles = ['Ссылки', 'Видео', 'Чат']
  const parent = cardTask('Прототип')
  proposes(service, 'propose_subtasks', () => ({ kind: 'subtasks', parent, titles }))
  const { card } = await asking(service, 'subtasks')
  const proposal = card('call-1')
  proposal.subtasks[0]!.change({ title: 'Проверить ссылки' })
  proposal.subtasks[1]!.change({ title: ' ' })
  proposal.apply()
  await settled()
  expect(service.functions.decided).toEqual([
    {
      kind: 'apply',
      change: {
        kind: 'subtasks',
        subtasks: [
          { index: 0, title: 'Проверить ссылки' },
          { index: 2, title: 'Чат' },
        ],
      },
    },
  ])
  expect(proposal.added.map(({ title }) => title)).toEqual(['Проверить ссылки', 'Чат'])
})

test('a deletion is chosen at once, unless the model has read a note for the same answer', async () => {
  const service = createService()
  const deletion = () => ({
    kind: 'delete' as const,
    tasks: [cardTask('Анкета'), cardTask('Лекция')],
  })
  proposes(service, 'propose_delete', deletion)
  const plain = (await asking(service, 'delete')).card('call-1')
  expect([plain.notes, plain.chosen.length]).toEqual([[], 2])
  plain.apply({ stopSession: true })
  await settled()
  expect(service.functions.decided.at(-1)).toEqual({
    kind: 'apply',
    change: { kind: 'delete', tasks: ['Анкета', 'Лекция'], stopSession: true },
  })
  stop()

  const other = createService()
  proposes(other, 'propose_delete', deletion)
  const note = { task: 'course', title: 'Разобрать заметки с курса' }
  other.functions.readings.set('get_task', ({ call }) => ({
    ...{ kind: 'answered', result: { call, output: {} }, notes: [note] },
  }))
  const { store, card } = await asking(other, 'note')
  other.play('delete-after-note', 1, Infinity, store.turns[0]!.answer!.id)
  await settled()
  const suspicious = card('call-2')
  expect(suspicious.notes).toEqual([note])
  expect([suspicious.chosen.length, suspicious.canApply]).toEqual([0, false])
  suspicious.apply()
  await settled()
  expect(other.functions.decided).toEqual([])
  // What the person chooses themselves is applied.
  suspicious.tasks[1]!.change({ isChosen: true })
  suspicious.apply()
  await settled()
  expect(other.functions.decided).toMatchObject([{ change: { tasks: ['Лекция'] } }])
  other.play('decided', 1, Infinity, store.turns[0]!.answer!.id)
  await settled()
  // Another answer has read nothing.
  store.send(recording('delete').asked)
  const { reply } = other.last()
  other.play('delete', 1)
  await settled()
  expect(store.proposal(reply, 'call-1')!.chosen).toHaveLength(2)
})

test('a search of the service counts as reading the notes it has found', async () => {
  const service = createService()
  proposes(service, 'propose_delete', () => ({ kind: 'delete', tasks: [cardTask('Лекция')] }))
  const notes = [
    { task: 'course', title: 'Разобрать заметки с курса' },
    { task: 'letter', title: 'Письмо' },
  ]
  service.functions.readings.set('search_notes', () => ({
    ...{ kind: 'answered', result: null, notes },
  }))
  const { card } = await asking(service, 'delete-after-search')
  expect(card('call-2').notes).toEqual(notes)
  expect([card('call-2').chosen.length, card('call-2').canApply]).toEqual([0, false])
})

test('an applied deletion shows what was deleted, whatever was read before it', async () => {
  const service = createService()
  const result = { status: 'applied' as const, deleted: [{ id: 'Лекция', title: 'Лекция' }] }
  service.functions.decisions.set('call-2', { id: 'call-2', result, version: 1, isTold: false })
  proposes(service, 'propose_delete', () => ({ kind: 'delete', tasks: [cardTask('Лекция')] }))
  const note = { task: 'course', title: 'Курс' }
  service.functions.readings.set('get_task', ({ call }) => ({
    ...{ kind: 'answered', result: { call, output: {} }, notes: [note] },
  }))
  const { store, card } = await asking(service, 'note')
  service.play('delete-after-note', 1, Infinity, store.turns[0]!.answer!.id)
  await settled()
  expect([card('call-2').status, card('call-2').tasks[0]!.isChosen]).toEqual(['applied', true])
})

const entry = (
  action: CatalogEntry['action'],
  index: number,
  more: Partial<CatalogEntry> = {},
) => ({
  ...{ index, action, id: `id-${index}`, name: 'Студия', color: null, tasks: 2 },
  ...{ before: { name: 'Студия', color: null, archived: false }, isInArchive: false },
  ...{ problem: null, isDone: false, ...more },
})

test('the changes of projects and labels go with what the person has corrected', async () => {
  const service = createService()
  let problem: string | null = null
  proposes(service, 'propose_subtasks', () => ({
    kind: 'catalog',
    entries: [
      entry('create_project', 0, { name: 'Ремонт', color: 'amber', before: null }),
      entry('rename_label', 1, { name: 'срочное' }),
      entry('archive_project', 2, { problem }),
      entry('create_label', 3, { name: 'дом', before: null }),
    ],
  }))
  const { card } = await asking(service, 'subtasks')
  const proposal = card('call-1')
  const [project, label, , other] = proposal.entries
  project!.change({ name: 'Дача', color: 'teal' })
  label!.change({ isChosen: false })
  // Without a name there is nothing to create yet.
  other!.change({ name: ' ' })
  expect(proposal.chosen).toHaveLength(2)
  service.functions.goesStale()
  proposal.apply()
  await settled()
  expect(proposal.status).toBe('stale')
  problem = 'Проект уже в архиве.'
  proposal.refresh()
  await settled()
  expect(proposal.entries.map(({ name, isChosen }) => [name, isChosen])).toEqual([
    ...[
      ['Дача', true],
      ['срочное', false],
      ['Студия', true],
      [' ', true],
    ],
  ])
  proposal.apply()
  await settled()
  expect(service.functions.decided.at(-1)).toEqual({
    kind: 'apply',
    change: { kind: 'catalog', changes: [{ index: 0, name: 'Дача', color: 'teal' }] },
  })
  expect([proposal.status, proposal.appliedCount]).toEqual(['applied', 1])
  proposal.undo()
  await settled()
  expect([proposal.status, proposal.entries[0]!.name]).toEqual(['pending', 'Дача'])
})

test('a repeat is applied as it shows, unless the task takes no changes', async () => {
  const service = createService()
  let problem: string | null = null
  const asked = { ...{ kind: 'repeat' as const, task: 'walk', ends: true }, from: null }
  proposes(service, 'propose_subtasks', () => ({
    ...{ kind: 'repeat', task: 'walk', title: 'Прогулка', project: null, turn: 'ends' },
    ...{
      from: '2026-12-28',
      last: null,
      repeat: null,
      time: null,
      rule: '[]',
      oneOff: null,
      dropped: [],
      problem,
    },
    ...{ before: { repeat: { kind: 'daily' }, time: null } },
    asked: { ...asked, repeat: null, time: undefined },
  }))
  const { card } = await asking(service, 'subtasks')
  const proposal = card('call-1')
  service.functions.goesStale()
  proposal.apply()
  await settled()
  problem = 'Задача уже удалена.'
  proposal.refresh()
  await settled()
  expect([proposal.status, proposal.canApply]).toEqual(['pending', false])
  expect(service.functions.decided).toEqual([{ kind: 'apply', change: { kind: 'repeat' } }])
})

test('a deletion of a label waits to be chosen after a note was read, and other changes do not', async () => {
  const service = createService()
  const note = { task: 'course', title: 'Курс' }
  service.functions.readings.set('get_task', ({ call }) => ({
    ...{ kind: 'answered', result: { call, output: {} }, notes: [note] },
  }))
  proposes(service, 'propose_delete', () => ({
    kind: 'catalog',
    entries: [entry('delete_label', 0), entry('rename_project', 1)],
  }))
  const { store, card } = await asking(service, 'note')
  service.play('delete-after-note', 1, Infinity, store.turns[0]!.answer!.id)
  await settled()
  const { notes, entries } = card('call-2')
  expect(notes).toEqual([note])
  expect(entries.map(({ isChosen }) => isChosen)).toEqual([false, true])
})
