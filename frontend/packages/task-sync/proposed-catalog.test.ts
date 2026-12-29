import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type {
  AskedCatalogChange,
  ProposalAnswer,
  ProposedCatalog,
  TaskSpace,
} from '@steady/task-sync'
import {
  catalogChangedProblem,
  catalogStaleProblem,
  labelBackProblem,
  labelUsedProblem,
  projectUsedProblem,
  proposalId,
  proposalStatus,
  takenNames,
  takenProblem,
  undoElsewhereProblem,
} from '@steady/task-sync/proposal'
import { activeSessionProblem } from '@steady/task-sync/project'
import { device, fakeFocus, sync, type Focus } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { itemsOf, labelsOf, projectsOf, when } from './tooling/watches.ts'

// The clock of the tests is on Wednesday.
const today = '2026-12-23'

const { open, closeAll } = testSpaces()
const proposal = proposalId('7d3f0c52-9d43-4c0e-8a55-0f6f1a2b3c4d', 'call_1')

const change = (
  action: AskedCatalogChange['action'],
  target: string | null,
  more: Partial<AskedCatalogChange> = {},
): AskedCatalogChange => ({ action, target, name: null, color: null, ...more })
const asking = (...changes: AskedCatalogChange[]) => ({ kind: 'catalog' as const, changes })
type Asked = ReturnType<typeof asking>

const stateOf = (answer: ProposalAnswer) => {
  if (!('state' in answer)) throw new Error(JSON.stringify(answer))
  return answer.state
}
/** Shows a card, as a client does with a new call or one it opens again. */
async function show(tasks: TaskSpace, asked: Asked, id = proposal) {
  const state = await tasks.readProposal(id, null)
  if (state.version === 0 && state.result === null)
    expect(await tasks.checkChange(id, asked)).toEqual([])
  return (await tasks.showChange(id, asked, state)) as ProposedCatalog
}
const press = (tasks: TaskSpace, { entries }: ProposedCatalog, id = proposal) =>
  tasks.applyProposal(id, {
    ...{ kind: 'catalog', changes: entries.map(({ index }) => ({ index })) },
  })
const applyAll = async (tasks: TaskSpace, asked: Asked, id = proposal) =>
  stateOf(await press(tasks, await show(tasks, asked, id), id)).result
const undo = (tasks: TaskSpace, id = proposal) => tasks.undoProposal(id, null)
const projects = async (tasks: TaskSpace) =>
  (await projectsOf(tasks, today)).map(({ name, color, archived }) => [name, color, archived])
const labels = async (tasks: TaskSpace) => (await labelsOf(tasks)).map(({ name }) => name)
const labelsByTitle = async (tasks: TaskSpace) =>
  Object.fromEntries(
    (await itemsOf(tasks, today, 'all')).map((item) => [
      item.title,
      item.labels.map(({ name }) => name),
    ]),
  )

describe('a Proposal of projects', () => {
  test('creates one with what the user has corrected, and nothing before', async () => {
    const tasks = open(accountA)
    const asked = asking(change('create_project', null, { name: ' Ремонт ', color: 'amber' }))
    const card = await show(tasks, asked)
    expect(card.entries).toMatchObject([{ name: 'Ремонт', color: 'amber', before: null }])
    expect(await projects(tasks)).toEqual([])
    const accepted = {
      kind: 'catalog' as const,
      changes: [{ index: 0, name: 'Дача', color: 'teal' as const }],
    }
    const { result } = stateOf(await tasks.applyProposal(proposal, accepted))
    const [made] = await projectsOf(tasks, today)
    expect(made).toMatchObject({ name: 'Дача', color: 'teal', archived: false })
    expect(result).toEqual({
      status: 'applied',
      catalog: [{ action: 'create_project', id: made!.id, name: 'Дача', color: 'teal' }],
    })
    // A second press changes nothing, and the card has what was applied.
    expect(stateOf(await press(tasks, card)).result).toEqual(result)
    expect(await projects(tasks)).toHaveLength(1)
    expect((await show(tasks, asked)).entries).toMatchObject([{ name: 'Дача', color: 'teal' }])
  })

  test('taken back leaves the new one in the archive, and brings the same one again', async () => {
    const tasks = open(accountA)
    const asked = asking(change('create_project', null, { name: 'Ремонт', color: 'amber' }))
    await applyAll(tasks, asked)
    const [made] = await projectsOf(tasks, today)
    expect(proposalStatus(stateOf(await undo(tasks)))).toBe('pending')
    expect(await projects(tasks)).toEqual([['Ремонт', 'amber', true]])
    const card = await show(tasks, asked)
    expect(card.entries).toMatchObject([{ isInArchive: true, problem: null }])
    stateOf(
      await tasks.applyProposal(proposal, {
        ...{ kind: 'catalog', changes: [{ index: 0, name: 'Дача', color: null }] },
      }),
    )
    // However often it is pressed, there is one.
    expect(await projectsOf(tasks, today)).toMatchObject([
      { id: made!.id, name: 'Дача', color: null, archived: false },
    ])
    stateOf(await undo(tasks))
    expect(await projects(tasks)).toEqual([['Дача', null, true]])
  })

  const uses: Record<string, [(tasks: TaskSpace, project: string) => Promise<unknown>, string]> = {
    'a task': [
      (tasks, project) => tasks.createTask({ title: 'Краска', day: today, project }),
      projectUsedProblem,
    ],
    'a deleted task': [
      async (tasks, project) => {
        const { taskId } = await tasks.createTask({ title: 'Краска', day: today, project })
        await tasks.deleteTask(taskId)
      },
      projectUsedProblem,
    ],
    'another name': [
      (tasks, project) => tasks.renameProject(project, 'Дача'),
      catalogChangedProblem,
    ],
    'another colour': [
      (tasks, project) => tasks.setProjectColor(project, 'rose'),
      catalogChangedProblem,
    ],
  }
  test.each(Object.entries(uses))('is not taken back after %s', async (_name, [use, problem]) => {
    const tasks = open(accountA)
    await applyAll(tasks, asking(change('create_project', null, { name: 'Ремонт' })))
    const [made] = await projectsOf(tasks, today)
    await use(tasks, made!.id)
    expect(await undo(tasks)).toEqual({ problem })
    expect((await projectsOf(tasks, today))[0]).toMatchObject({ archived: false })
  })

  test('renames, colours, archives and restores, each with «Отменить»', async () => {
    const tasks = open(accountA)
    const studio = await tasks.createProject({ name: 'Студия', color: 'studio' })
    await tasks.createTask({ title: 'Макет', day: today, project: studio.id })
    await tasks.createTask({ title: 'Письмо', day: null, project: studio.id })
    const before = [['Студия', 'studio', false]]
    const cases: [AskedCatalogChange, unknown[]][] = [
      [
        change('rename_project', studio.id, { name: 'Мастерская' }),
        ['Мастерская', 'studio', false],
      ],
      [change('recolor_project', studio.id, { color: 'violet' }), ['Студия', 'violet', false]],
      [change('archive_project', studio.id), ['Студия', 'studio', true]],
    ]
    for (const [index, [asked, after]] of cases.entries()) {
      const id = proposalId(randomUUID(), `call_${index}`)
      const { entries } = await show(tasks, asking(asked), id)
      expect(entries).toMatchObject([
        { before: { name: 'Студия', color: 'studio', archived: false }, tasks: 2 },
      ])
      await applyAll(tasks, asking(asked), id)
      expect(await projects(tasks)).toEqual([after])
      stateOf(await undo(tasks, id))
      expect(await projects(tasks)).toEqual(before)
    }
    await tasks.archiveProject(studio.id)
    // The model knows an archived project by its name alone.
    const restored = asking(change('restore_project', ' студия '))
    const result = await applyAll(tasks, restored)
    expect(result).toMatchObject({ catalog: [{ id: studio.id, name: 'Студия' }] })
    expect(await projects(tasks)).toEqual(before)
    stateOf(await undo(tasks))
    expect(await projects(tasks)).toEqual([['Студия', 'studio', true]])
  })

  test('in the archive meanwhile is not renamed until the card is read anew', async () => {
    const tasks = open(accountA)
    const studio = await tasks.createProject({ name: 'Студия' })
    const asked = asking(change('rename_project', studio.id, { name: 'Мастерская' }))
    const card = await show(tasks, asked)
    await tasks.archiveProject(studio.id)
    expect(await press(tasks, card)).toEqual({ stale: catalogStaleProblem })
    expect(await projects(tasks)).toEqual([['Студия', null, true]])
    expect((await show(tasks, asked)).entries).toMatchObject([
      { before: { archived: true }, problem: null },
    ])
    // The same card of the archive has nothing left to do.
    const other = proposalId(randomUUID(), 'call_2')
    await tasks.restoreProject(studio.id)
    const archiving = asking(change('archive_project', studio.id))
    const waiting = await show(tasks, archiving, other)
    await tasks.archiveProject(studio.id)
    expect(await press(tasks, waiting, other)).toEqual({ stale: catalogStaleProblem })
    expect((await show(tasks, archiving, other)).entries).toMatchObject([
      { problem: 'Проект уже в архиве.' },
    ])
  })

  test('of the session stays out of the archive', async () => {
    const tasks = open(accountA)
    const studio = await tasks.createProject({ name: 'Студия' })
    const { id } = await tasks.createTask({ title: 'Макет', day: today, project: studio.id })
    await tasks.startSession({ tool: 'stopwatch', occurrence: id })
    const card = await show(tasks, asking(change('archive_project', studio.id)))
    expect(await press(tasks, card)).toEqual({ problem: activeSessionProblem })
    expect(await projects(tasks)).toEqual([['Студия', null, false]])
  })
})

describe('a Proposal of labels', () => {
  test('makes no second one with a taken name, whatever its case', async () => {
    const tasks = open(accountA)
    const important = await tasks.createLabel({ name: 'важное' })
    const asked = asking(change('create_label', null, { name: 'Важное' }))
    const card = await show(tasks, asked)
    // The card is there to choose another name in.
    expect(card.entries).toMatchObject([{ name: 'Важное', problem: null }])
    expect(await press(tasks, card)).toEqual({ problem: takenProblem('важное') })
    expect(await labels(tasks)).toEqual(['важное'])
    const other = { kind: 'catalog' as const, changes: [{ index: 0, name: 'срочно' }] }
    stateOf(await tasks.applyProposal(proposal, other))
    expect(await labels(tasks)).toEqual(['важное', 'срочно'])
    // Neither does a rename take it.
    const made = (await labelsOf(tasks)).find(({ name }) => name === 'срочно')!
    const renaming = asking(change('rename_label', made.id, { name: 'ВАЖНОЕ' }))
    const id = proposalId(randomUUID(), 'call_2')
    expect(await press(tasks, await show(tasks, renaming, id), id)).toEqual({
      problem: takenProblem('важное'),
    })
    // Its own name in another case is free.
    await applyAll(
      tasks,
      asking(change('rename_label', important.id, { name: 'Важное' })),
      proposalId(randomUUID(), 'call_3'),
    )
    expect(await labels(tasks)).toEqual(['Важное', 'срочно'])
  })

  test('a new one goes with «Отменить» until a task has it, and comes back by its id', async () => {
    const tasks = open(accountA)
    const asked = asking(change('create_label', null, { name: 'срочно' }))
    await applyAll(tasks, asked)
    const [made] = await labelsOf(tasks)
    stateOf(await undo(tasks))
    expect(await labels(tasks)).toEqual([])
    stateOf(
      await tasks.applyProposal(proposal, {
        ...{ kind: 'catalog', changes: [{ index: 0, name: 'горит' }] },
      }),
    )
    expect(await labelsOf(tasks)).toMatchObject([{ id: made!.id, name: 'горит' }])
    await tasks.createTask({ title: 'Макет', day: today, labels: [made!.id] })
    expect(await undo(tasks)).toEqual({ problem: labelUsedProblem })
    expect(await labelsByTitle(tasks)).toEqual({ Макет: ['горит'] })
  })

  test('deleted with many tasks, it comes back to each of them', async () => {
    const tasks = open(accountA)
    const [reading, other] = [
      await tasks.createLabel({ name: 'чтение' }),
      await tasks.createLabel({ name: 'дом' }),
    ]
    const made = []
    for (let index = 0; index < 60; index += 1)
      made.push(
        await tasks.createTask({
          ...{ title: `Глава ${index}`, day: today },
          labels: index % 2 ? [reading.id] : [reading.id, other.id],
        }),
      )
    const subtask = await tasks.addChild(made[0]!.taskId, { title: 'Конспект' })
    await tasks.setTaskLabel(subtask.taskId, reading.id, true)
    await tasks.setCompleted(made[1]!.id, true)
    await tasks.deleteTask(made[2]!.taskId)
    const before = await labelsByTitle(tasks)
    const asked = asking(change('delete_label', reading.id))
    // A deleted task does not count, and a subtask counts with its task.
    expect((await show(tasks, asked)).entries).toMatchObject([{ name: 'чтение', tasks: 59 }])
    await applyAll(tasks, asked)
    expect(await labels(tasks)).toEqual(['дом'])
    expect((await itemsOf(tasks, today, 'all')).length).toBe(58)
    // What was done with a task meanwhile stays, and one that is gone for good is no matter.
    await tasks.renameTask(made[3]!.taskId, 'Глава третья')
    await tasks.undoCreation(made[4]!.taskId)
    await closeAll()
    const again = open(accountA)
    stateOf(await undo(again))
    const { 'Глава 3': third, 'Глава 4': _fourth, ...others } = before
    expect(await labelsByTitle(again)).toEqual({ ...others, 'Глава третья': third })
    await again.restoreTask(made[2]!.taskId)
    expect((await labelsByTitle(again))['Глава 2']).toEqual(['чтение', 'дом'])
    // Deleted once more, it is taken from the tasks of now.
    expect(proposalStatus(stateOf(await press(again, await show(again, asked))))).toBe('applied')
    expect(new Set(Object.values(await labelsByTitle(again)).flat())).toEqual(new Set(['дом']))
  })

  test('does not come back beside another one with its name', async () => {
    const tasks = open(accountA)
    const reading = await tasks.createLabel({ name: 'чтение' })
    await applyAll(tasks, asking(change('delete_label', reading.id)))
    await tasks.createLabel({ name: 'Чтение' })
    expect(await undo(tasks)).toEqual({ problem: labelBackProblem('Чтение') })
    expect(await labels(tasks)).toEqual(['Чтение'])
  })

  test('gone while the card waits is told, and nothing is applied', async () => {
    const tasks = open(accountA)
    const reading = await tasks.createLabel({ name: 'чтение' })
    const asked = asking(change('rename_label', reading.id, { name: 'книги' }))
    const card = await show(tasks, asked)
    await tasks.deleteLabel(reading.id)
    expect(await press(tasks, card)).toEqual({ stale: catalogStaleProblem })
    expect((await show(tasks, asked)).entries).toMatchObject([
      { before: { name: 'чтение' }, problem: 'Метка удалена.' },
    ])
  })
})

describe('several changes at once', () => {
  async function several(tasks: TaskSpace) {
    const study = await tasks.createProject({ name: 'Обучение', color: 'learning' })
    const important = await tasks.createLabel({ name: 'важное' })
    const asked = asking(
      change('create_project', null, { name: 'Ремонт', color: 'amber' }),
      change('rename_label', important.id, { name: 'срочное' }),
      // The name is free by then.
      change('create_label', null, { name: 'важное' }),
      change('archive_project', study.id),
      change('recolor_project', study.id, { color: 'rose' }),
    )
    return { study, important, asked }
  }

  test('are applied in their order, and taken back as a whole', async () => {
    const tasks = open(accountA)
    const { asked } = await several(tasks)
    await applyAll(tasks, asked)
    expect(await projects(tasks)).toEqual([
      ['Обучение', 'rose', true],
      ['Ремонт', 'amber', false],
    ])
    expect((await labels(tasks)).sort()).toEqual(['важное', 'срочное'])
    stateOf(await undo(tasks))
    expect(await projects(tasks)).toEqual([
      ['Обучение', 'learning', false],
      ['Ремонт', 'amber', true],
    ])
    expect(await labels(tasks)).toEqual(['важное'])
  })

  test('only the chosen ones are, and a refusal of one leaves all of them', async () => {
    const tasks = open(accountA)
    const { asked, study } = await several(tasks)
    const { entries } = await show(tasks, asked)
    // Without the rename the name of the new label is taken.
    const without = entries.filter(({ action }) => action !== 'rename_label')
    expect(await press(tasks, { kind: 'catalog', entries: without })).toEqual({
      problem: takenProblem('важное'),
    })
    expect(await projects(tasks)).toEqual([['Обучение', 'learning', false]])
    const { id } = await tasks.createTask({ title: 'Глава', day: today, project: study.id })
    await tasks.startSession({ tool: 'stopwatch', occurrence: id })
    expect(await press(tasks, { kind: 'catalog', entries })).toEqual({
      problem: `«Обучение»: ${activeSessionProblem}`,
    })
    expect(await projects(tasks)).toEqual([['Обучение', 'learning', false]])
    expect(await labels(tasks)).toEqual(['важное'])
    const chosen = entries.filter(({ action }) => action === 'create_project')
    stateOf(await press(tasks, { kind: 'catalog', entries: chosen }))
    expect(await projects(tasks)).toHaveLength(2)
    expect((await show(tasks, asked)).entries).toHaveLength(1)
    // The ones left out are in the card again.
    const session = await when<{ id: string } | null>((...on) => tasks.watchSession(...on))
    await tasks.stopSession(session!.id)
    stateOf(await undo(tasks))
    expect((await show(tasks, asked)).entries).toHaveLength(5)
  })

  test('leave out what is so already', async () => {
    const tasks = open(accountA)
    const studio = await tasks.createProject({ name: 'Студия', color: 'studio' })
    const { entries } = await show(
      tasks,
      asking(
        change('rename_project', studio.id, { name: 'Студия' }),
        change('recolor_project', studio.id, { color: 'violet' }),
      ),
    )
    expect(entries.map(({ index, action }) => [index, action])).toEqual([[1, 'recolor_project']])
  })
})

test('what the model has wrong is told by its place', async () => {
  const tasks = open(accountA)
  const [first, second] = [
    await tasks.createProject({ name: 'Студия' }),
    await tasks.createProject({ name: 'студия' }),
  ]
  await tasks.archiveProject((await tasks.createProject({ name: 'Старое' })).id)
  const gone = randomUUID()
  const problems = await tasks.checkChange(
    proposal,
    asking(
      change('create_project', null, { name: ' ' }),
      change('rename_project', 'Нет такого', { name: 'Дача' }),
      change('delete_label', gone),
      change('archive_project', 'Студия'),
      change('rename_project', first.id, { name: 'Дача' }),
      change('rename_project', first.id, { name: 'Дом' }),
      change('create_label', null, { name: 'я'.repeat(101) }),
    ),
  )
  expect(problems).toEqual([
    'changes[0].name: Введите название проекта.',
    'changes[1].id: такого проекта нет. В архиве: «Старое».',
    `changes[2].id: метки ${gone} нет.`,
    'changes[3].id: таких проектов несколько. Назови id: ' +
      `«Студия» от 23 дек.: ${first.id}; «студия» от 23 дек.: ${second.id}.`,
    'changes[5].id: это уже меняет другая запись.',
    'changes[6].name: Сократите название до 100 символов. Сейчас 101.',
  ])
  expect(await tasks.checkChange(proposal, asking(change('archive_project', 'Старое')))).toEqual([
    '«Старое»: Проект уже в архиве.',
  ])
  expect(
    await tasks.showChange(proposal, asking(change('archive_project', first.id)), {
      ...{ result: null, version: 0, isTold: true },
    }),
  ).toMatchObject({ entries: [{ name: 'Студия' }] })
})

test('a name is taken by the labels and the changes before it, but not by what is left out', () => {
  const known = [{ id: 'a', name: 'важное' }]
  const taken = (isChosen: boolean) =>
    takenNames(
      [
        { action: 'rename_label', id: 'a', name: 'срочное', isChosen },
        { action: 'create_label', id: 'b', name: 'Важное', isChosen: true },
        { action: 'create_label', id: 'c', name: 'срочное', isChosen: true },
        { action: 'create_project', id: 'd', name: 'важное', isChosen: true },
      ],
      known,
    )
  expect(taken(true)).toEqual([null, null, 'срочное', null])
  expect(taken(false)).toEqual([null, 'важное', null, null])
})

describe('on two devices', () => {
  async function two() {
    const focus = fakeFocus()
    const [mac, other] = [device('mac', focus), device('other', focus)]
    const studio = await mac.createProject({ name: 'Студия', color: 'studio' })
    const reading = await mac.createLabel({ name: 'чтение' })
    const task = await mac.createTask({ title: 'Глава', day: today, labels: [reading.id] })
    await both(focus, mac, other)
    return { focus, mac, other, studio, reading, task }
  }
  async function both(focus: Focus, ...devices: TaskSpace[]) {
    for (const each of [...devices, ...devices]) await sync(each, focus)
  }

  test('a change that has come makes the card out of date', async () => {
    const { focus, mac, other, studio } = await two()
    const asked = asking(change('rename_project', studio.id, { name: 'Мастерская' }))
    const card = await show(other, asked)
    await mac.renameProject(studio.id, 'Ателье')
    await both(focus, mac, other)
    expect(await press(other, card)).toEqual({ stale: catalogStaleProblem })
    expect((await show(other, asked)).entries).toMatchObject([{ before: { name: 'Ателье' } }])
    stateOf(await press(other, await show(other, asked)))
    await both(focus, other, mac)
    expect(await projects(mac)).toEqual([['Мастерская', 'studio', false]])
  })

  test('the same card makes one project and one label, whoever is the first', async () => {
    const { focus, mac, other } = await two()
    const asked = asking(
      change('create_project', null, { name: 'Ремонт' }),
      change('create_label', null, { name: 'срочно' }),
    )
    const card = await show(other, asked)
    const result = await applyAll(mac, asked)
    await both(focus, mac, other)
    expect(await press(other, card)).toEqual({ stale: catalogStaleProblem })
    expect((await show(other, asked)).entries).toMatchObject([
      { problem: 'Проект уже создан.' },
      { problem: 'Метка уже создана.' },
    ])
    expect(await projects(other)).toHaveLength(2)
    expect(await labels(other)).toEqual(['чтение', 'срочно'])
    // Told by the service, it shows what was applied there, and only that device takes it back.
    const heard = await other.readProposal(proposal, result)
    expect(await other.showChange(proposal, asked, heard)).toMatchObject({
      ...{ isElsewhere: true, entries: [{ name: 'Ремонт', before: null }, { name: 'срочно' }] },
    })
    expect(await other.undoProposal(proposal, result)).toEqual({ problem: undoElsewhereProblem })
  })

  test('offline on both, it is still one of each', async () => {
    const { focus, mac, other } = await two()
    const asked = asking(
      change('create_project', null, { name: 'Ремонт' }),
      change('create_label', null, { name: 'срочно' }),
    )
    focus.online = false
    await applyAll(mac, asked)
    await applyAll(other, asked)
    focus.online = true
    await both(focus, mac, other)
    for (const tasks of [mac, other]) {
      await expect.poll(() => projects(tasks)).toHaveLength(2)
      expect(await labels(tasks)).toEqual(['чтение', 'срочно'])
    }
  })

  test('a deleted label is taken from the tasks of both, and comes back to them', async () => {
    const { focus, mac, other, reading, task } = await two()
    const asked = asking(change('delete_label', reading.id))
    await applyAll(mac, asked)
    await both(focus, mac, other)
    expect(await labelsByTitle(other)).toEqual({ Глава: [] })
    await other.renameTask(task.taskId, 'Первая глава')
    await both(focus, other, mac)
    stateOf(await undo(mac))
    await both(focus, mac, other)
    for (const tasks of [mac, other])
      expect(await labelsByTitle(tasks)).toEqual({ 'Первая глава': ['чтение'] })
  })

  test('«Отменить» does not overwrite the name another device has given since', async () => {
    const { focus, mac, other, reading } = await two()
    await applyAll(mac, asking(change('rename_label', reading.id, { name: 'книги' })))
    await both(focus, mac, other)
    await other.renameLabel(reading.id, 'учёба')
    await both(focus, other, mac)
    expect(await undo(mac)).toEqual({ problem: catalogChangedProblem })
    expect(await labels(mac)).toEqual(['учёба'])
  })
})
