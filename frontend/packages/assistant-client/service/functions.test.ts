import { randomUUID } from 'node:crypto'
import type { FunctionCall } from '@steady/stores/assistant-api'
import type {
  AcceptedChange,
  AskedChange,
  ProposalResult,
  ProposalState,
  ProposedChange,
} from '@steady/task-sync'
import { proposalId, readChange } from '@steady/task-sync/proposal'
import { describe, expect, test, vi } from 'vitest'
import { decide, openCall, type FunctionSpace } from './functions.ts'

const message = '7d3f0c52-9d43-4c0e-8a55-0f6f1a2b3c4d'
const project = randomUUID()
const call = (input: unknown, more: Partial<FunctionCall> = {}): FunctionCall => ({
  ...{ message, call: 'call-1', name: 'propose_create', input },
  ...more,
})
const doctor = { title: 'Сходить к врачу', day: '2026-12-30' }
const waiting = { result: null, version: 0, isTold: true }
const whole = {
  ...{ ...doctor, time: null, project: null, labels: [], repeat: null, subtasks: [] },
}

/** The tasks of the account, whose rules the tests of the package check. */
function createSpace(problems: string[] = []) {
  return {
    ...{ readAssignable: vi.fn(), readCatalog: vi.fn(), findTasks: vi.fn(), readTasks: vi.fn() },
    ...{ readReport: vi.fn(), watchTasks: vi.fn() },
    checkChange: vi.fn(async (_proposal: string, _change: AskedChange) => problems),
    showChange: vi.fn(
      async (
        _proposal: string,
        change: AskedChange,
        _state: ProposalState,
      ): Promise<ProposedChange | null> => (change.kind === 'create' ? readChange(change) : null),
    ),
    readProposal: vi.fn(async (_proposal: string, heard: ProposalResult | null) => ({
      ...{ ...waiting, result: heard },
    })),
    applyProposal: vi.fn(async (_proposal: string, _change: AcceptedChange) => ({
      state: waiting,
    })),
    declineProposal: vi.fn(async () => waiting),
    undoProposal: vi.fn(async () => ({ state: waiting })),
    keepTold: vi.fn(),
  } satisfies FunctionSpace
}

test('what the model leaves out has its first value, and a card waits', async () => {
  const space = createSpace()
  const gym = { title: 'Зал', day: '2026-12-29', repeat: { kind: 'days', days: [1] } }
  const opened = await openCall(space, call({ tasks: [doctor, gym] }))
  expect(opened).toEqual({
    ...{ kind: 'proposed', state: waiting },
    change: {
      kind: 'create',
      // The first Monday from the day on.
      tasks: [whole, { ...whole, ...gym, day: '2027-01-04' }],
    },
  })
  expect(space.readProposal).toHaveBeenCalledWith(proposalId(message, 'call-1'), null)
})

test('a repeat without a day begins today', async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 29, 20) })
  const daily = { title: 'Зарядка', time: '07:30', repeat: { kind: 'daily' } }
  const opened = await openCall(createSpace(), call({ tasks: [daily, { title: 'Ёлка' }] }))
  vi.useRealTimers()
  expect(opened).toMatchObject({
    change: {
      tasks: [
        { title: 'Зарядка', day: '2026-12-29' },
        { title: 'Ёлка', day: null },
      ],
    },
  })
})

test.each<[string, Partial<FunctionCall> & { input: unknown }, RegExp]>([
  ['no tasks', { input: { tasks: [] } }, /tasks/],
  ['a made up field', { input: { tasks: [{ ...doctor, mood: 'good' }] } }, /mood/],
  ['a project that is no id', { input: { tasks: [{ ...doctor, project: 'Личное' }] } }, /project/],
  [
    'an unknown repeat',
    { input: { tasks: [{ ...doctor, repeat: { kind: 'monthly' } }] } },
    /repeat/,
  ],
  ['a list in place of the arguments', { input: [doctor] }, /./],
  ['an unknown function', { input: {}, name: 'drop_tables' }, /drop_tables/],
  ['a name every object has', { input: {}, name: 'constructor' }, /constructor/],
])('the model is told of %s, and there is no card', async (_name, { input, ...more }, told) => {
  const space = createSpace()
  const opened = await openCall(space, call(input, more))
  expect(opened).toMatchObject({ kind: 'answered', result: { call: 'call-1' } })
  const { result } = opened as Extract<typeof opened, { kind: 'answered' }>
  expect(result && 'error' in result && result.error).toMatch(told)
  expect(space.readProposal).not.toHaveBeenCalled()
})

test('the model is told what the tasks of the account refuse', async () => {
  const space = createSpace([
    'tasks[0].project: Проект не найден.',
    'tasks[0].day: Такого дня нет.',
  ])
  expect(await openCall(space, call({ tasks: [{ ...doctor, project }] }))).toEqual({
    kind: 'answered',
    result: {
      call: 'call-1',
      error: 'tasks[0].project: Проект не найден.\ntasks[0].day: Такого дня нет.',
    },
  })
})

test('a decided Proposal is shown whatever has become of its projects', async () => {
  const space = createSpace(['tasks[0].project: Проект в архиве.'])
  const output = { status: 'cancelled', closed_by_message: true }
  const opened = await openCall(space, call({ tasks: [doctor] }, { output }))
  expect(opened).toMatchObject({ kind: 'proposed', state: { result: output } })
  expect(space.checkChange).not.toHaveBeenCalled()
  // What cannot be read is not shown, and the model is not answered twice.
  for (const wrong of [{ status: 'later' }, 1, null])
    expect(await openCall(space, call({ tasks: [doctor] }, { output: wrong }))).toEqual({
      ...{ kind: 'answered', result: null },
    })
})

test('a decision goes to the Proposal of the call', async () => {
  const space = createSpace()
  const proposal = proposalId(message, 'call-1')
  const change: AcceptedChange = { kind: 'create', tasks: [{ ...whole, index: 2 }] }
  await decide(space, call({}), { kind: 'apply', change })
  expect(space.applyProposal).toHaveBeenCalledWith(proposal, change)
  await decide(space, call({}), { kind: 'decline', byMessage: true })
  expect(space.declineProposal).toHaveBeenCalledWith(proposal, { kind: 'decline', byMessage: true })
  // Another device has applied it: what it has created comes from the service.
  const { labels: _labels, ...task } = whole
  const output = { status: 'applied', tasks: [{ ...task, labels: [], id: project }] }
  await decide(space, call({}, { output }), { kind: 'undo' })
  expect(space.undoProposal).toHaveBeenCalledWith(proposal, output)
  await expect(decide(space, call({}, { name: 'find' }), { kind: 'undo' })).rejects.toThrow()
})

test('what a function throws by itself is no answer for the model', async () => {
  const space = createSpace()
  space.readProposal.mockRejectedValue(new Error('disk'))
  await expect(openCall(space, call({ tasks: [doctor] }))).rejects.toThrow('disk')
})

describe('the changes of tasks that are there', () => {
  const task = randomUUID()
  const day = `${randomUUID()}@2026-12-28`
  async function asked(name: string, input: unknown) {
    const space = createSpace()
    const opened = await openCall(space, call(input, { name }))
    return space.checkChange.mock.calls[0]?.[1] ?? opened
  }

  test('one change of many tasks is one of each, and null leaves a value alone', async () => {
    const label = randomUUID()
    const changes = [
      { ids: [task, day, task], day: '2027-01-04', time: null, project: null, note: null },
      { ids: [task], time: 'none', project: 'inbox', priority: 'none', note: 'none', title: null },
      { ids: [day], add_labels: [label], remove_labels: [], add_to_note: ' ', mark: 'done' },
      { ids: [day], day: 'none', project, title: 'Бег', priority: 'high', add_to_note: 'Вода' },
    ]
    expect(await asked('propose_changes', { changes })).toEqual({
      kind: 'edit',
      tasks: [
        { task, edit: { day: '2027-01-04' } },
        { task: day, edit: { day: '2027-01-04' } },
        { task, edit: { time: null, project: null, priority: null, note: null } },
        { task: day, edit: { add_labels: [label], mark: 'done' } },
        {
          task: day,
          edit: { day: null, project, title: 'Бег', priority: 'high', add_to_note: 'Вода' },
        },
      ],
    })
    expect(await asked('propose_subtasks', { task, titles: ['Раз'] })).toEqual({
      ...{ kind: 'subtasks', task, titles: ['Раз'] },
    })
    expect(await asked('propose_delete', { tasks: [task, day] })).toEqual({
      ...{ kind: 'delete', tasks: [task, day] },
    })
  })

  test.each([
    ['propose_changes', { changes: [{ ids: [], day: '2027-01-04' }] }, /ids/],
    ['propose_changes', { changes: [{ ids: [task], repeat: 'daily' }] }, /repeat/],
    ['propose_changes', { changes: [{ ids: [task], project: 'Личное' }] }, /project/],
    ['propose_changes', { changes: [{ ids: [task], mark: 'later' }] }, /mark/],
    ['propose_subtasks', { task, titles: [] }, /titles/],
    ['propose_delete', { tasks: 'all' }, /tasks/],
  ])('%s with %j has no card, and the model is told', async (name, input, told) => {
    expect(await asked(name, input)).toMatchObject({
      result: { error: expect.stringMatching(told) },
    })
  })

  test('what was applied is read back, also by another device', async () => {
    const results: [name: string, input: unknown, output: unknown][] = [
      [
        'propose_changes',
        { changes: [{ ids: [task], day: 'none' }] },
        // What is null was taken away, and what is not there has not changed.
        { status: 'applied', changed: [{ id: task, title: 'Анкета', day: null, mark: 'done' }] },
      ],
      [
        'propose_subtasks',
        { task, titles: ['Раз'] },
        {
          ...{ status: 'applied', parent: { id: task, title: 'Анкета' } },
          added: [{ id: project, title: 'Раз' }],
        },
      ],
      [
        'propose_delete',
        { tasks: [task] },
        { status: 'applied', deleted: [{ id: task, title: 'Анкета' }] },
      ],
    ]
    for (const [name, input, output] of results) {
      const space = createSpace()
      await openCall(space, call(input, { name, output }))
      expect(space.readProposal.mock.calls[0]![1]).toEqual(output)
    }
  })
})

describe('projects, labels and repeats', () => {
  const task = randomUUID()
  async function asked(name: string, input: unknown) {
    const space = createSpace()
    const opened = await openCall(space, call(input, { name }))
    return space.checkChange.mock.calls[0]?.[1] ?? opened
  }

  test('what the model leaves out is not asked for, and «none» takes a value away', async () => {
    const changes = [
      { action: 'create_project', name: 'Ремонт', color: 'amber' },
      { action: 'recolor_project', id: project, color: 'none' },
      { action: 'restore_project', id: 'Студия', name: null, color: null },
    ]
    expect(await asked('propose_catalog', { changes })).toEqual({
      kind: 'catalog',
      changes: [
        { action: 'create_project', target: null, name: 'Ремонт', color: 'amber' },
        { action: 'recolor_project', target: project, name: null, color: null },
        { action: 'restore_project', target: 'Студия', name: null, color: null },
      ],
    })
    const days = { kind: 'days', days: [2, 4] }
    expect(await asked('propose_repeat', { task, repeat: days, time: null })).toEqual({
      ...{ kind: 'repeat', task, repeat: days, ends: false, from: null, time: undefined },
    })
    const rest = { from_day: '2027-01-04', time: 'none' }
    expect(await asked('propose_repeat', { task, ...rest })).toEqual({
      ...{ kind: 'repeat', task, repeat: null, ends: false, from: '2027-01-04', time: null },
    })
  })

  test.each([
    ['propose_catalog', { changes: [] }, /changes/],
    ['propose_catalog', { changes: [{ action: 'delete_project', id: project }] }, /action/],
    ['propose_catalog', { changes: [{ action: 'recolor_project', id: project }] }, /color/],
    [
      'propose_catalog',
      { changes: [{ action: 'recolor_project', id: project, color: 'red' }] },
      /color/,
    ],
    ['propose_repeat', { task, repeat: { kind: 'every_three_days' } }, /repeat/],
    ['propose_repeat', { task, repeat: { kind: 'days', days: [8] } }, /days/],
  ])('%s with %j has no card, and the model is told', async (name, input, told) => {
    expect(await asked(name, input)).toMatchObject({
      result: { error: expect.stringMatching(told) },
    })
  })

  test('what was applied is read back, also by another device', async () => {
    const results: [name: string, input: unknown, output: unknown][] = [
      [
        'propose_catalog',
        { changes: [{ action: 'delete_label', id: project }] },
        {
          status: 'applied',
          catalog: [
            { action: 'recolor_project', id: project, name: 'Студия', color: null },
            { action: 'delete_label', id: task, name: 'чтение' },
          ],
        },
      ],
      [
        'propose_repeat',
        { task, ends: true },
        {
          status: 'applied',
          repeated: {
            ...{ id: task, title: 'Прогулка', repeat: null, from_day: '2027-01-04', time: null },
          },
        },
      ],
    ]
    for (const [name, input, output] of results) {
      const space = createSpace()
      await openCall(space, call(input, { name, output }))
      expect(space.readProposal.mock.calls[0]![1]).toEqual(output)
    }
  })
})

describe('the time tools and the settings', () => {
  const tool = (name: string, input: unknown, more: Partial<FunctionCall> = {}) =>
    call(input, { name, ...more })
  /** What the space is asked to propose. */
  async function asked(name: string, input: unknown) {
    const space = createSpace()
    await openCall(space, tool(name, input))
    return space.checkChange.mock.calls[0]?.[1]
  }

  test('what the model leaves out or writes as null is not asked for', async () => {
    expect(await asked('propose_timer', { action: 'pause' })).toEqual({
      ...{ kind: 'timer', action: 'pause', tool: null, task: null },
    })
    const some = { theme: 'dark', work: 50, profile_name: null, intervals: null, auto_next: false }
    expect(await asked('propose_settings', some)).toEqual({
      ...{ kind: 'settings', values: { theme: 'dark', work: 50, auto_next: false } },
    })
    // The name is taken away.
    expect(await asked('propose_settings', { profile_name: '' })).toMatchObject({
      values: { profile_name: '' },
    })
  })

  test.each([
    ['propose_timer', { action: 'restart' }, /action/],
    ['propose_timer', { action: 'start', tool: 'timer' }, /tool/],
    ['propose_settings', { theme: 'blue' }, /theme/],
    ['propose_settings', { password: 'new' }, /password/],
    ['propose_settings', { work: 'долго' }, /work/],
  ])('%s with %j has no card, and the model is told', async (name, input, told) => {
    const opened = await openCall(createSpace(), tool(name, input))
    expect(opened).toMatchObject({ result: { error: expect.stringMatching(told) } })
  })

  test('what this Mac does not have answers no card that may wait on another one', async () => {
    const none = createSpace(['Сейчас ничего не запущено.'])
    const pause = (more: Partial<FunctionCall>) =>
      openCall(none, tool('propose_timer', { action: 'pause' }, more))
    expect(await pause({ isAskedHere: true })).toMatchObject({
      result: { error: 'Сейчас ничего не запущено.' },
    })
    expect(await pause({ isAskedHere: false })).toEqual({ kind: 'answered', result: null })
    // Wrong arguments are wrong everywhere.
    const wrong = await openCall(none, tool('propose_timer', { action: 'restart' }))
    expect(wrong).toMatchObject({ result: { error: expect.any(String) } })
  })

  test('what was applied is read back, also by another device', async () => {
    const timer = {
      ...{ action: 'start', tool: 'pomodoro', task: null, title: null, project: null },
      plan: {
        ...{ work: 25, short_break: 5, long_break: 15, intervals: 4, long_break_after: 4 },
        ...{ auto_break: false, auto_next: true },
      },
    }
    for (const [name, input, output] of [
      ['propose_timer', { action: 'start' }, { status: 'applied', timer }],
      ['propose_settings', { theme: 'dark' }, { status: 'applied', settings: { theme: 'dark' } }],
      [
        'propose_settings',
        { profile_name: '' },
        { status: 'applied', settings: { profile_name: null } },
      ],
    ] as const) {
      const space = createSpace()
      // Without anything to show there is no card, and the model is not answered twice.
      expect(await openCall(space, tool(name, input, { output }))).toEqual({
        ...{ kind: 'answered', result: null },
      })
      expect(space.showChange.mock.calls[0]?.[2].result).toEqual(output)
    }
  })
})
