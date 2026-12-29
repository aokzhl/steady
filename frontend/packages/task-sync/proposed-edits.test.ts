import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type {
  AskedChange,
  ProposalAnswer,
  ProposalState,
  ProposedChange,
  Repeat,
  TaskSpace,
} from '@steady/task-sync'
import { taskReference } from '@steady/task-sync/asked-tasks'
import {
  allAlreadyProblem,
  editRows,
  isMove,
  isOfSeries,
  longestReadNote,
  offeredDays,
  plannedLabel,
  proposalId,
  proposalStatus,
  subtasksChangedProblem,
  tasksChangedProblem,
  tasksStaleProblem,
  undoElsewhereProblem,
  type ProposedDeletion,
  type ProposedEdits,
  type ProposedSubtasks,
  type SubtasksAdded,
  type TaskEdit,
} from '@steady/task-sync/proposal'
import { projectArchivedProblem } from '@steady/task-sync/task-refusal'
import { sessionOwnerProblem, sessionSkipProblem } from '@steady/task-sync/time-session'
import { newDraft } from './model/task-draft.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, detailsOf, itemsOf, outline, periodOf, when } from './tooling/watches.ts'

// The clock of the tests is on Wednesday.
const yesterday = '2026-12-22'
const today = '2026-12-23'
const tomorrow = '2026-12-24'
const monday = '2026-12-28'
const daily: Repeat = { kind: 'daily' }

const { open, closeAll } = testSpaces()
const message = '7d3f0c52-9d43-4c0e-8a55-0f6f1a2b3c4d'
const proposal = proposalId(message, 'call_1')

const stateOf = (answer: ProposalAnswer): ProposalState => {
  if (!('state' in answer)) throw new Error(JSON.stringify(answer))
  return answer.state
}
const edits = (...tasks: [task: string, edit: TaskEdit][]) => ({
  ...{ kind: 'edit' as const, tasks: tasks.map(([task, edit]) => ({ task, edit })) },
})
type Shown<Asked> = Asked extends { kind: 'edit' }
  ? ProposedEdits
  : Asked extends { kind: 'delete' }
    ? ProposedDeletion
    : ProposedSubtasks
/** Shows a card, as a client does with a new call or one it opens again. */
async function show<Asked extends AskedChange>(tasks: TaskSpace, asked: Asked, id = proposal) {
  const state = await tasks.readProposal(id, null)
  if (state.version === 0 && state.result === null)
    expect(await tasks.checkChange(id, asked)).toEqual([])
  return (await tasks.showChange(id, asked, state)) as ProposedChange as Shown<Asked>
}
/** Applies the whole card. */
const applyAll = async (tasks: TaskSpace, asked: ReturnType<typeof edits>, id = proposal) => {
  const { tasks: shown } = await show(tasks, asked, id)
  return tasks.applyProposal(id, { kind: 'edit', tasks: shown.map(({ task }) => ({ task })) })
}
const undo = (tasks: TaskSpace, id = proposal) => tasks.undoProposal(id, null)
const add = (tasks: TaskSpace, title: string, day: string | null = yesterday) =>
  tasks.createTask({ title, day })
const all = (tasks: TaskSpace) => itemsOf(tasks, today, 'all')
const one = async (tasks: TaskSpace, title: string) =>
  (await all(tasks)).find((item) => item.title === title)!
const sessionOf = (tasks: TaskSpace) => when((...on) => tasks.watchSession(...on))
const daysByTitle = async (tasks: TaskSpace) =>
  Object.fromEntries((await all(tasks)).map((item) => [item.title, item.scheduledOn]))

describe('a Proposal of changes', () => {
  test('moves the chosen tasks, and nothing before', async () => {
    const tasks = open(accountA)
    const made = [
      await add(tasks, 'Анкета'),
      await add(tasks, 'Лекция'),
      await add(tasks, 'Прототип'),
    ]
    const asked = edits(...made.map(({ taskId }): [string, TaskEdit] => [taskId, { day: monday }]))
    const card = await show(tasks, asked)
    expect(isMove(card)).toBe(true)
    expect(card.tasks.map(({ title, before, edit }) => [title, before!.day, edit.day])).toEqual([
      ...[
        ['Анкета', yesterday, monday],
        ['Лекция', yesterday, monday],
        ['Прототип', yesterday, monday],
      ],
    ])
    expect(new Set(Object.values(await daysByTitle(tasks)))).toEqual(new Set([yesterday]))

    // One is left out, and another goes to the day the user has chosen.
    const accepted = {
      kind: 'edit' as const,
      tasks: [{ task: made[0]!.taskId }, { task: made[1]!.taskId, day: tomorrow }],
    }
    const { result } = stateOf(await tasks.applyProposal(proposal, accepted))
    expect(result).toEqual({
      status: 'applied',
      changed: [
        { id: made[0]!.taskId, title: 'Анкета', day: monday },
        { id: made[1]!.taskId, title: 'Лекция', day: tomorrow },
      ],
    })
    const moved = { Анкета: monday, Лекция: tomorrow, Прототип: yesterday }
    expect(await daysByTitle(tasks)).toEqual(moved)
    // A second press changes nothing, and the card has only what was applied.
    expect(stateOf(await applyAll(tasks, asked)).result).toEqual(result)
    expect(await daysByTitle(tasks)).toEqual(moved)
    expect((await show(tasks, asked)).tasks.map(({ edit }) => edit.day)).toEqual([monday, tomorrow])

    expect(proposalStatus(stateOf(await undo(tasks)))).toBe('pending')
    expect(new Set(Object.values(await daysByTitle(tasks)))).toEqual(new Set([yesterday]))
    expect((await show(tasks, asked)).tasks).toHaveLength(3)
  })

  test('changes every value of several tasks at once, and brings the old ones back', async () => {
    const tasks = open(accountA)
    const [studio, home] = [
      await tasks.createProject({ name: 'Студия' }),
      await tasks.createProject({ name: 'Личное' }),
    ]
    const [urgent, reading] = [
      await tasks.createLabel({ name: 'важное' }),
      await tasks.createLabel({ name: 'чтение' }),
    ]
    await tasks.saveDraft({
      ...newDraft('inbox', today),
      ...{ title: 'Макет', day: today, plannedTime: 600, project: studio.id },
      ...{ priority: 'low', labels: [reading.id], note: 'Черновик' },
    })
    const { taskId: first } = await tasks.createTaskFromDraft()
    const { taskId: second } = await add(tasks, 'Письмо', null)
    const third = await add(tasks, 'Счёт', today)
    await tasks.setCompleted(third.id, true)
    const markedAt = (await itemsOf(tasks, today, 'completed'))[0]!.completedAt
    const read = async () => {
      const found = await tasks.readTasks(
        [first, second, third.taskId].map((task) => ({ task, source: null })),
      )
      return found.map((each) => {
        const { item, note } = each!
        return [
          ...[item.title, item.scheduledOn, item.plannedTime, item.project?.name ?? null],
          ...[item.priority, item.labels.map(({ name }) => name), item.completed, note],
          item.completedAt,
        ]
      })
    }
    const before = await read()
    const asked = edits(
      [
        first,
        {
          ...{ title: ' Макет лендинга ', day: tomorrow, time: '12:30', project: home.id },
          ...{ priority: 'high', add_labels: [urgent.id], remove_labels: [reading.id] },
          add_to_note: 'Две версии',
        },
      ],
      [second, { day: today, note: 'Спросить о сроке', mark: 'done' }],
      [third.taskId, { mark: 'open' }],
    )
    stateOf(await applyAll(tasks, asked))
    expect(await read()).toEqual([
      ...[
        ['Макет лендинга', tomorrow, 750, 'Личное', 'high', ['важное'], false],
        ['Письмо', today, null, null, null, [], true],
        ['Счёт', today, null, null, null, [], false],
      ].map((values, index) => [
        ...values,
        ['Черновик\n\nДве версии', 'Спросить о сроке', null][index],
        index === 1 ? expect.any(String) : null,
      ]),
    ])
    stateOf(await undo(tasks))
    expect(await read()).toEqual(before)
    expect(before[2]!.at(-1)).toBe(markedAt)
  })

  test('takes the time away with the date, and brings both back', async () => {
    const tasks = open(accountA)
    await tasks.saveDraft({
      ...newDraft('inbox', today),
      ...{ title: 'Созвон', day: today, plannedTime: 600 },
    })
    const { taskId } = await tasks.createTaskFromDraft()
    stateOf(await applyAll(tasks, edits([taskId, { day: null }])))
    expect(await one(tasks, 'Созвон')).toMatchObject({ scheduledOn: null, plannedTime: null })
    stateOf(await undo(tasks))
    expect(await one(tasks, 'Созвон')).toMatchObject({ scheduledOn: today, plannedTime: 600 })
  })

  const since: Record<string, (tasks: TaskSpace, task: string, occurrence: string) => unknown> = {
    'its day': (tasks, _, occurrence) =>
      tasks.moveTask({ occurrence, from: yesterday, to: tomorrow }),
    'its title': (tasks, task) => tasks.renameTask(task, 'Другое'),
    'its time': (tasks, _, occurrence) => tasks.setPlannedTime(occurrence, 600),
    'its mark': (tasks, _, occurrence) => tasks.setCompleted(occurrence, true),
    'its priority': (tasks, task) => tasks.setPriority(task, 'high'),
    'its deletion': (tasks, task) => tasks.deleteTask(task),
    'its undone creation': (tasks, task) => tasks.undoCreation(task),
  }
  test.each(Object.entries(since))(
    'changes nothing after a change of %s, until it is read anew',
    async (name, change) => {
      const tasks = open(accountA)
      const [first, second] = [await add(tasks, 'Анкета'), await add(tasks, 'Лекция')]
      const asked = edits(
        [first.taskId, { day: monday, priority: 'low' }],
        [second.taskId, { day: monday, priority: 'low' }],
      )
      const card = await show(tasks, asked)
      await change(tasks, second.taskId, second.id)
      const whole = {
        ...{ kind: 'edit' as const, tasks: card.tasks.map(({ task }) => ({ task })) },
      }
      expect(await tasks.applyProposal(proposal, whole)).toEqual({ stale: tasksStaleProblem })
      expect((await one(tasks, 'Анкета')).scheduledOn).toBe(yesterday)

      const again = await show(tasks, asked)
      const isGone = name.includes('deletion') || name.includes('creation')
      expect(again.tasks[1]!.problem !== null).toBe(isGone)
      const left = again.tasks.filter(({ problem }) => problem === null)
      const answer = await tasks.applyProposal(proposal, {
        ...{ kind: 'edit', tasks: left.map(({ task }) => ({ task })) },
      })
      expect(proposalStatus(stateOf(answer))).toBe('applied')
      expect((await one(tasks, 'Анкета')).scheduledOn).toBe(monday)
    },
  )

  test('is not in the way of what it neither shows nor changes, nor of a task left out', async () => {
    const tasks = open(accountA)
    const [first, second] = [await add(tasks, 'Анкета'), await add(tasks, 'Лекция')]
    const asked = edits([first.taskId, { day: monday }], [second.taskId, { day: monday }])
    await show(tasks, asked)
    await tasks.setNote(first.taskId, 'Ответы в таблице')
    await tasks.renameTask(second.taskId, 'Другая лекция')
    const accepted = { kind: 'edit' as const, tasks: [{ task: first.taskId }] }
    stateOf(await tasks.applyProposal(proposal, accepted))
    expect(await daysByTitle(tasks)).toEqual({ Анкета: monday, 'Другая лекция': yesterday })
  })

  test('refuses to put old values over new ones, all or nothing', async () => {
    const tasks = open(accountA)
    const [first, second] = [await add(tasks, 'Анкета'), await add(tasks, 'Лекция')]
    const asked = edits([first.taskId, { day: monday }], [second.taskId, { day: monday }])
    stateOf(await applyAll(tasks, asked))
    // What the Proposal has not changed is no reason to refuse.
    await tasks.renameTask(first.taskId, 'Ответы анкеты')
    await tasks.moveTask({ occurrence: second.id, from: monday, to: tomorrow })
    expect(await undo(tasks)).toEqual({ problem: tasksChangedProblem })
    expect(await daysByTitle(tasks)).toEqual({ 'Ответы анкеты': monday, Лекция: tomorrow })
    await tasks.moveTask({ occurrence: second.id, from: tomorrow, to: monday })
    stateOf(await undo(tasks))
    expect(await daysByTitle(tasks)).toEqual({ 'Ответы анкеты': yesterday, Лекция: yesterday })
  })

  test('survives a restart, both while it waits and once it is applied', async () => {
    const tasks = open(accountA)
    const { taskId } = await add(tasks, 'Анкета')
    const gym = await addSeries(tasks, 'Зал', { day: today, repeat: daily })
    const asked = edits([taskId, { day: monday }], [taskReference(gym), { mark: 'done' }])
    await show(tasks, asked)
    await closeAll()
    const again = open(accountA)
    const applied = stateOf(await applyAll(again, asked))
    await closeAll()
    const third = open(accountA)
    expect(await third.readProposal(proposal, null)).toEqual(applied)
    expect((await show(third, asked)).tasks.map(({ before }) => before!.day)).toEqual([
      ...[yesterday, today],
    ])
    stateOf(await undo(third))
    expect((await one(third, 'Анкета')).scheduledOn).toBe(yesterday)
    expect((await periodOf(third, today, today))[0]).toMatchObject({ completed: false })
  })

  test('does not go over an archived project, whichever way', async () => {
    const tasks = open(accountA)
    const [old, next] = [
      await tasks.createProject({ name: 'Старое' }),
      await tasks.createProject({ name: 'Новое' }),
    ]
    const { taskId } = await tasks.createTask({ title: 'Анкета', day: today, project: old.id })
    const other = await add(tasks, 'Письмо')
    const asked = edits([taskId, { project: next.id }], [other.taskId, { project: next.id }])
    const card = await show(tasks, asked)
    await tasks.archiveProject(next.id)
    const whole = { kind: 'edit' as const, tasks: card.tasks.map(({ task }) => ({ task })) }
    expect(await tasks.applyProposal(proposal, whole)).toEqual({
      problem: '«Анкета»: Проект в архиве. Выберите другой.',
    })
    await tasks.restoreProject(next.id)
    stateOf(await tasks.applyProposal(proposal, whole))
    await tasks.archiveProject(old.id)
    expect(await undo(tasks)).toEqual({ problem: 'Прежний проект в архиве. Отменить нельзя.' })
    expect((await one(tasks, 'Анкета')).project!.name).toBe('Новое')
    await tasks.archiveProject(next.id)
    // A task in the archive takes no changes.
    const another = proposalId(message, 'call_2')
    expect(await tasks.checkChange(another, edits([taskId, { day: monday }]))).toEqual([
      `${taskId}: ${projectArchivedProblem}`,
    ])
  })
})

describe('a day of a series', () => {
  const later = '2026-12-25'
  async function gym(tasks: TaskSpace) {
    const task = await addSeries(tasks, 'Зал', { day: today, repeat: daily, plannedTime: 600 })
    return { ...task, day: (on: string) => `${task.taskId}@${on}` }
  }
  const days = async (tasks: TaskSpace) =>
    (await periodOf(tasks, today, '2026-12-27')).map(
      ({ scheduledOn, completed }) => scheduledOn!.slice(-2) + (completed ? ' ✓' : ''),
    )

  test('moves or is marked alone: the others and the rule stay', async () => {
    const tasks = open(accountA)
    const task = await gym(tasks)
    const asked = edits(
      [task.day(tomorrow), { day: later }],
      [task.day('2026-12-26'), { mark: 'done' }],
    )
    const card = await show(tasks, asked)
    expect(card.tasks.map(isOfSeries)).toEqual([false, false])
    stateOf(await applyAll(tasks, asked))
    expect(await days(tasks)).toEqual(['23', '25', '25', '26 ✓', '27'])
    const rule = (await one(tasks, 'Зал')).series!.rule
    expect(rule).toEqual([{ from: today, repeat: daily, time: 600 }])
    stateOf(await undo(tasks))
    expect(await days(tasks)).toEqual(['23', '24', '25', '26', '27'])
  })

  test('without a named day is the current one', async () => {
    const tasks = open(accountA)
    const task = await gym(tasks)
    const card = await show(tasks, edits([task.taskId, { mark: 'done' }]))
    expect(card.tasks[0]!.task).toBe(task.day(today))
  })

  test('has neither a time of its own nor «Без даты», and shares its title', async () => {
    const tasks = open(accountA)
    const task = await gym(tasks)
    const wrong = edits(
      [task.day(today), { time: '12:00' }],
      [task.day(tomorrow), { day: null }],
      [task.day(later), { mark: 'skipped' }],
    )
    expect(await tasks.checkChange(proposal, wrong)).toEqual([
      expect.stringContaining('time: Время у повтора одно на все дни'),
      expect.stringContaining('day: У дня повторяющейся задачи всегда есть дата.'),
      expect.stringContaining('mark: Пропустить можно только неделю'),
    ])
    const titles = edits(
      [task.day(today), { title: 'Бег' }],
      [task.day(tomorrow), { title: 'Йога' }],
    )
    expect(await tasks.checkChange(proposal, titles)).toHaveLength(1)
    const same = edits(
      [task.day(today), { title: 'Бег', add_to_note: 'Взять воду' }],
      [task.day(tomorrow), { title: 'Бег', add_to_note: 'Взять воду' }],
    )
    const card = await show(tasks, same)
    expect(card.tasks.map(isOfSeries)).toEqual([true, true])
    stateOf(await applyAll(tasks, same))
    const [read] = await tasks.readTasks([{ task: task.taskId, source: null }])
    expect(read).toMatchObject({ item: { title: 'Бег' }, note: 'Взять воду' })
    stateOf(await undo(tasks))
    expect(await one(tasks, 'Зал')).toBeDefined()
  })

  test('of a week takes a day of it, none again or a skip', async () => {
    const tasks = open(accountA)
    const { taskId } = await addSeries(tasks, 'Уборка', { day: today, repeat: { kind: 'weekly' } })
    const week = `${taskId}@week-2026-12-21`
    expect(await tasks.checkChange(proposal, edits([week, { day: monday }]))).toEqual([
      expect.stringContaining('Недельное дело можно перенести только на день его недели'),
    ])
    const asked = edits([week, { day: '2026-12-26' }])
    const [row] = (await show(tasks, asked)).tasks
    expect(plannedLabel(row!.before!, today)).toBe('Эта неделя')
    expect(offeredDays(row!.before!, today, []).map(({ label }) => label)).toEqual([
      ...['Сегодня', 'Завтра', '25 дек.', '26 дек.', '27 дек.', 'День не выбран'],
    ])
    stateOf(await applyAll(tasks, asked))
    expect((await one(tasks, 'Уборка')).scheduledOn).toBe('2026-12-26')
    stateOf(await undo(tasks))
    expect((await one(tasks, 'Уборка')).scheduledOn).toBeNull()

    const skipping = proposalId(message, 'call_2')
    stateOf(await applyAll(tasks, edits([week, { mark: 'skipped' }]), skipping))
    expect((await one(tasks, 'Уборка')).series!.on).toBe(monday)
    stateOf(await undo(tasks, skipping))
    expect((await one(tasks, 'Уборка')).series!.on).toBe('2026-12-21')
  })
})

test('a subtask changes only what is its own', async () => {
  const tasks = open(accountA)
  const { taskId } = await add(tasks, 'Макет', today)
  const draft = await tasks.addChild(taskId, { title: 'Черновик' })
  const review = await tasks.addChild(taskId, { title: 'Ревью' })
  expect(await tasks.checkChange(proposal, edits([draft.taskId, { day: monday }]))).toEqual([
    `${draft.taskId}: task: Проект, расписание и приоритет у подзадачи — как у её задачи.`,
  ])
  const asked = edits([draft.taskId, { title: 'Эскиз' }], [review.taskId, { mark: 'done' }])
  expect((await show(tasks, asked)).tasks[0]).toMatchObject({ parent: 'Макет', title: 'Черновик' })
  stateOf(await applyAll(tasks, asked))
  const children = async () =>
    (await one(tasks, 'Макет')).children.map(({ title, completed }) => [title, completed])
  expect(await children()).toEqual([
    ['Эскиз', false],
    ['Ревью', true],
  ])
  stateOf(await undo(tasks))
  expect(await children()).toEqual([
    ['Черновик', false],
    ['Ревью', false],
  ])
})

describe('the session of a time tool', () => {
  test('ends with the mark of its task, as in the list, and stays with any other change', async () => {
    const tasks = open(accountA)
    const [first, second] = [await add(tasks, 'Анкета'), await add(tasks, 'Лекция')]
    await tasks.startSession({ tool: 'stopwatch', occurrence: first.id })
    stateOf(await applyAll(tasks, edits([first.taskId, { day: monday }])))
    expect(await sessionOf(tasks)).toMatchObject({ owner: { task: first.taskId } })
    const asked = edits([first.taskId, { mark: 'done' }], [second.taskId, { mark: 'done' }])
    stateOf(await applyAll(tasks, asked, proposalId(message, 'call_2')))
    expect(await sessionOf(tasks)).toBeNull()
    expect((await itemsOf(tasks, today, 'completed')).map(({ title }) => title).sort()).toEqual([
      ...['Анкета', 'Лекция'],
    ])
  })

  test('keeps its week from a skip', async () => {
    const tasks = open(accountA)
    const other = await add(tasks, 'Анкета')
    const { id, taskId } = await addSeries(tasks, 'Уборка', {
      ...{ day: today, repeat: { kind: 'weekly' } },
    })
    await tasks.startSession({ tool: 'stopwatch', occurrence: id })
    const asked = edits([other.taskId, { mark: 'done' }], [taskId, { mark: 'skipped' }])
    expect(await applyAll(tasks, asked)).toEqual({ problem: `«Уборка»: ${sessionSkipProblem}` })
    expect((await one(tasks, 'Анкета')).completed).toBe(false)
  })
})

describe('a Proposal of a deletion', () => {
  const deletion = (...tasks: string[]) => ({ kind: 'delete' as const, tasks })
  const accept = (tasks: readonly { task: string }[], stopSession = false) => ({
    ...{ kind: 'delete' as const, tasks: tasks.map(({ task }) => task), stopSession },
  })
  const deleted = async (tasks: TaskSpace) =>
    (await itemsOf(tasks, today, 'deleted')).map(({ title }) => title).sort()

  test('moves the chosen tasks to «Удалённые», and «Отменить» brings them back', async () => {
    const tasks = open(accountA)
    const lecture = await add(tasks, 'Лекция')
    const gym = await addSeries(tasks, 'Зал', { day: today, repeat: daily })
    const project = await add(tasks, 'Макет')
    const child = await tasks.addChild(project.taskId, { title: 'Черновик' })
    const kept = await add(tasks, 'Анкета')
    // Two days of a series are one task, and a subtask goes with its own.
    const asked = deletion(
      ...[lecture.taskId, `${gym.taskId}@${today}`, `${gym.taskId}@${tomorrow}`],
      ...[project.taskId, child.taskId, kept.taskId],
    )
    const { tasks: shown } = await show(tasks, asked)
    expect(shown.map(({ title }) => title)).toEqual(['Лекция', 'Зал', 'Макет', 'Анкета'])
    expect(await deleted(tasks)).toEqual([])
    const { result } = stateOf(await tasks.applyProposal(proposal, accept(shown.slice(0, 3))))
    expect(result).toMatchObject({ deleted: [{ title: 'Лекция' }, { title: 'Зал' }, {}] })
    expect(await deleted(tasks)).toEqual(['Зал', 'Лекция', 'Макет'])
    expect((await show(tasks, asked)).tasks).toHaveLength(3)
    stateOf(await undo(tasks))
    expect(await deleted(tasks)).toEqual([])
    expect(outline(await all(tasks)).sort()).toEqual([
      ...['Анкета', 'Зал', 'Лекция', 'Макет', 'Макет › Черновик'],
    ])
  })

  test('is out of date once anything of a task has changed', async () => {
    const tasks = open(accountA)
    const { taskId } = await add(tasks, 'Лекция')
    const asked = deletion(taskId)
    const { tasks: shown } = await show(tasks, asked)
    await tasks.setNote(taskId, 'Важный конспект')
    expect(await tasks.applyProposal(proposal, accept(shown))).toEqual({ stale: tasksStaleProblem })
    expect(await deleted(tasks)).toEqual([])
    stateOf(await tasks.applyProposal(proposal, accept((await show(tasks, asked)).tasks)))
    expect(await deleted(tasks)).toEqual(['Лекция'])
  })

  test('is not taken back over a deletion of the user themselves', async () => {
    const tasks = open(accountA)
    const [first, second] = [await add(tasks, 'Анкета'), await add(tasks, 'Лекция')]
    const { tasks: shown } = await show(tasks, deletion(first.taskId, second.taskId))
    stateOf(await tasks.applyProposal(proposal, accept(shown)))
    await tasks.restoreTask(first.taskId)
    await tasks.deleteTask(first.taskId)
    expect(await undo(tasks)).toEqual({ problem: tasksChangedProblem })
    expect(await deleted(tasks)).toEqual(['Анкета', 'Лекция'])
    // One that is back already is no reason to refuse.
    await tasks.restoreTask(first.taskId)
    stateOf(await undo(tasks))
    expect(await deleted(tasks)).toEqual([])
  })

  test('asks before it stops the session, also of a subtask, and keeps its time', async () => {
    const tasks = open(accountA)
    const { taskId } = await add(tasks, 'Макет')
    const child = await tasks.addChild(taskId, { title: 'Черновик' })
    const other = await add(tasks, 'Лекция')
    await tasks.startSession({ tool: 'stopwatch', occurrence: child.id })
    const { tasks: shown } = await show(tasks, deletion(taskId, other.taskId))
    expect(await tasks.applyProposal(proposal, accept(shown))).toEqual({
      problem: sessionOwnerProblem,
    })
    expect(await deleted(tasks)).toEqual([])
    stateOf(await tasks.applyProposal(proposal, accept(shown, true)))
    expect(await deleted(tasks)).toEqual(['Лекция', 'Макет'])
    expect(await sessionOf(tasks)).toBeNull()
    // The restoration starts no session.
    stateOf(await undo(tasks))
    expect(await deleted(tasks)).toEqual([])
  })
})

describe('a Proposal of subtasks', () => {
  const titles = ['Проверить ссылки', 'Записать видео', 'Отправить']
  const accept = (...subtasks: { index: number; title: string }[]) => ({
    ...{ kind: 'subtasks' as const, subtasks },
  })
  const steps = async (tasks: TaskSpace, title: string) =>
    (await one(tasks, title)).children.map((child) => child.title)

  test('adds the chosen ones as the user has corrected them', async () => {
    const tasks = open(accountA)
    const { taskId } = await add(tasks, 'Прототип')
    await tasks.addChild(taskId, { title: 'Собрать' })
    const asked = { kind: 'subtasks' as const, task: taskId, titles }
    expect(await show(tasks, asked)).toMatchObject({ parent: { title: 'Прототип' }, titles })
    expect(await steps(tasks, 'Прототип')).toEqual(['Собрать'])
    const chosen = accept(
      { index: 0, title: ' Проверить тексты ' },
      { index: 2, title: titles[2]! },
    )
    const { result } = stateOf(await tasks.applyProposal(proposal, chosen))
    expect(result).toMatchObject({
      parent: { id: taskId, title: 'Прототип' },
      added: [{ title: 'Проверить тексты' }, { title: 'Отправить' }],
    })
    expect(await steps(tasks, 'Прототип')).toEqual(['Собрать', 'Проверить тексты', 'Отправить'])
    expect(await show(tasks, asked)).toMatchObject({ titles: ['Проверить тексты', 'Отправить'] })
    stateOf(await undo(tasks))
    expect(await steps(tasks, 'Прототип')).toEqual(['Собрать'])
    expect(await itemsOf(tasks, today, 'deleted')).toEqual([])
    expect(await show(tasks, asked)).toMatchObject({ titles })
  })

  test('of a series are of its current day and the later ones', async () => {
    const tasks = open(accountA)
    const gym = await addSeries(tasks, 'Зал', { day: yesterday, repeat: daily })
    const asked = {
      kind: 'subtasks' as const,
      task: `${gym.taskId}@${tomorrow}`,
      titles: ['Разминка'],
    }
    await show(tasks, asked)
    stateOf(await tasks.applyProposal(proposal, accept({ index: 0, title: 'Разминка' })))
    const planned = await periodOf(tasks, yesterday, tomorrow)
    expect(planned.map(({ children }) => children.length)).toEqual([0, 1, 1])
    await tasks.setCompleted(planned[2]!.children[0]!.id, true)
    expect(await undo(tasks)).toEqual({ problem: subtasksChangedProblem })
    await tasks.setCompleted(planned[2]!.children[0]!.id, false)
    stateOf(await undo(tasks))
    expect((await periodOf(tasks, today, today))[0]!.children).toEqual([])
  })

  test('are refused where a task takes none, and wait anew when it has changed', async () => {
    const tasks = open(accountA)
    const { taskId } = await add(tasks, 'Прототип')
    const child = await tasks.addChild(taskId, { title: 'Собрать' })
    const ask = (task: string, names = titles) => ({
      ...{ kind: 'subtasks' as const, task, titles: names },
    })
    const other = proposalId(message, 'call_2')
    expect(await tasks.checkChange(other, ask(child.taskId))).toEqual([
      'task: У подзадачи не бывает своих подзадач.',
    ])
    expect(await tasks.checkChange(other, ask(taskId, ['']))).toEqual([
      'titles[0]: Введите название задачи.',
    ])
    await show(tasks, ask(taskId))
    await tasks.addChild(taskId, { title: titles[0]! })
    const chosen = accept({ index: 0, title: titles[0]! })
    expect(await tasks.applyProposal(proposal, chosen)).toEqual({ stale: tasksStaleProblem })
    await tasks.deleteTask(taskId)
    expect((await show(tasks, ask(taskId))).parent.problem).toBe('Задача уже удалена.')
    expect(await tasks.applyProposal(proposal, chosen)).toEqual({ stale: tasksStaleProblem })
  })

  test.each(['title', 'note', 'mark'])('stay after a new %s', async (part) => {
    const tasks = open(accountA)
    const { taskId } = await add(tasks, 'Прототип')
    await show(tasks, { kind: 'subtasks', task: taskId, titles })
    const answer = await tasks.applyProposal(proposal, accept({ index: 0, title: titles[0]! }))
    const { added } = stateOf(answer).result as SubtasksAdded
    const [child] = (await one(tasks, 'Прототип')).children
    if (part === 'title') await tasks.renameTask(added[0]!.id, 'Ссылки')
    if (part === 'note') await tasks.setNote(added[0]!.id, 'Все страницы')
    if (part === 'mark') await tasks.setCompleted(child!.id, true)
    expect(await undo(tasks)).toEqual({ problem: subtasksChangedProblem })
    expect(await steps(tasks, 'Прототип')).toHaveLength(1)
  })
})

describe('what a Proposal must not lose', () => {
  const steps = { kind: 'subtasks' as const }
  test('a subtask with a note, also when the user has deleted it since', async () => {
    const tasks = open(accountA)
    const { taskId } = await add(tasks, 'Прототип')
    await show(tasks, { ...steps, task: taskId, titles: ['Раз', 'Два'] })
    const subtasks = ['Раз', 'Два'].map((title, index) => ({ index, title }))
    const answer = await tasks.applyProposal(proposal, { ...steps, subtasks })
    const [first, second] = (stateOf(answer).result as SubtasksAdded).added
    await tasks.setNote(first!.id, 'Важное')
    await tasks.deleteTask(first!.id)
    expect(await undo(tasks)).toEqual({ problem: subtasksChangedProblem })
    expect(await itemsOf(tasks, today, 'deleted')).toHaveLength(1)
    // One without any work is no reason to refuse.
    await tasks.restoreTask(first!.id)
    await tasks.setNote(first!.id, null)
    await tasks.deleteTask(second!.id)
    stateOf(await undo(tasks))
    expect(await itemsOf(tasks, today, 'deleted')).toEqual([])
  })

  test('the time of a series that ended, whose last day gets a date', async () => {
    const tasks = open(accountA)
    const gym = await addSeries(tasks, 'Зал', { day: today, repeat: daily, plannedTime: 600 })
    await tasks.setSchedule(gym.id, { day: today, plannedTime: 600, repeat: null })
    await tasks.moveTask({ occurrence: gym.id, from: today, to: null })
    stateOf(await applyAll(tasks, edits([gym.taskId, { day: tomorrow }])))
    expect(await one(tasks, 'Зал')).toMatchObject({ scheduledOn: tomorrow, plannedTime: 600 })
    stateOf(await undo(tasks))
    expect((await one(tasks, 'Зал')).scheduledOn).toBeNull()
    await tasks.moveTask({ occurrence: gym.id, from: null, to: tomorrow })
    expect((await one(tasks, 'Зал')).plannedTime).toBe(600)
  })

  test('a session the user has begun since on a task that was done', async () => {
    const tasks = open(accountA)
    const { id, taskId } = await add(tasks, 'Анкета')
    await tasks.setCompleted(id, true)
    stateOf(await applyAll(tasks, edits([taskId, { mark: 'open' }])))
    await tasks.startSession({ tool: 'stopwatch', occurrence: id })
    expect(await undo(tasks)).toEqual({ problem: sessionOwnerProblem })
    expect(await sessionOf(tasks)).not.toBeNull()
  })

  test('what has changed within the subtasks of a deleted task', async () => {
    const tasks = open(accountA)
    const { taskId } = await add(tasks, 'Макет')
    const child = await tasks.addChild(taskId, { title: 'Черновик' })
    const asked = { kind: 'delete' as const, tasks: [taskId] }
    const accepted = { ...asked, stopSession: false }
    await show(tasks, asked)
    await tasks.setNote(child.taskId, 'Две версии')
    expect(await tasks.applyProposal(proposal, accepted)).toEqual({ stale: tasksStaleProblem })
    await show(tasks, asked)
    await tasks.setCompleted(child.id, true)
    expect(await tasks.applyProposal(proposal, accepted)).toEqual({ stale: tasksStaleProblem })
  })

  test('the time, when the user gives a day in place of «Без даты»', async () => {
    const tasks = open(accountA)
    const { id, taskId } = await add(tasks, 'Созвон', today)
    await tasks.setPlannedTime(id, 600)
    await show(tasks, edits([taskId, { day: null }]))
    const accepted = { kind: 'edit' as const, tasks: [{ task: taskId, day: tomorrow }] }
    stateOf(await tasks.applyProposal(proposal, accepted))
    expect(await one(tasks, 'Созвон')).toMatchObject({ scheduledOn: tomorrow, plannedTime: 600 })
    stateOf(await undo(tasks))
    expect(await one(tasks, 'Созвон')).toMatchObject({ scheduledOn: today, plannedTime: 600 })
  })

  test('the end of a note the model gets only the beginning of', async () => {
    const tasks = open(accountA)
    const { taskId } = await add(tasks, 'Конспект')
    await tasks.setNote(taskId, 'а'.repeat(longestReadNote + 1))
    expect(await tasks.checkChange(proposal, edits([taskId, { note: 'Коротко' }]))).toEqual([
      expect.stringContaining('note: Заметка длиннее'),
    ])
    expect(await tasks.checkChange(proposal, edits([taskId, { add_to_note: 'Ещё' }]))).toEqual([])
  })

  test('the reason, with the task it is of', async () => {
    const tasks = open(accountA)
    const old = await tasks.createProject({ name: 'Старое' })
    const { taskId } = await tasks.createTask({ title: 'Анкета', day: today, project: old.id })
    const other = await add(tasks, 'Лекция')
    const label = await tasks.createLabel({ name: 'важное' })
    const asked = { kind: 'delete' as const, tasks: [taskId, other.taskId] }
    await show(tasks, asked)
    await tasks.archiveProject(old.id)
    const accepted = { ...asked, stopSession: false }
    expect(await tasks.applyProposal(proposal, accepted)).toEqual({ stale: tasksStaleProblem })
    const again = await show(tasks, asked)
    expect(again.tasks.map(({ problem }) => problem)).toEqual([projectArchivedProblem, null])

    // A label that is gone is not told as given.
    const labelling = proposalId(message, 'call_2')
    const given = edits([other.taskId, { add_labels: [label.id], day: monday }])
    const card = await show(tasks, given, labelling)
    await tasks.deleteLabel(label.id)
    const whole = { kind: 'edit' as const, tasks: card.tasks.map(({ task }) => ({ task })) }
    expect(await tasks.applyProposal(labelling, whole)).toEqual({ stale: tasksStaleProblem })
    expect((await show(tasks, given, labelling)).tasks[0]!.edit).toEqual({ day: monday })
  })
})

describe('two devices', () => {
  async function pair() {
    const focus = fakeFocus()
    const [mac, other] = [device('mac', focus), device('other', focus)]
    const { taskId, id } = await add(mac, 'Анкета')
    await sync(mac, focus)
    await sync(other, focus)
    return { focus, mac, other, taskId, id }
  }

  test('what has come from the other one makes the card out of date', async () => {
    const { focus, mac, other, taskId, id } = await pair()
    const card = await show(mac, edits([taskId, { day: monday }]))
    await other.moveTask({ occurrence: id, from: yesterday, to: tomorrow })
    await sync(other, focus)
    await sync(mac, focus)
    const whole = { kind: 'edit' as const, tasks: card.tasks.map(({ task }) => ({ task })) }
    expect(await mac.applyProposal(proposal, whole)).toEqual({ stale: tasksStaleProblem })
    expect((await one(mac, 'Анкета')).scheduledOn).toBe(tomorrow)
  })

  test('what has not come yet is not overwritten: Focus finds the conflict', async () => {
    const { focus, mac, other, taskId, id } = await pair()
    await show(mac, edits([taskId, { day: monday }]))
    await other.moveTask({ occurrence: id, from: yesterday, to: tomorrow })
    await sync(other, focus)
    stateOf(await applyAll(mac, edits([taskId, { day: monday }])))
    await sync(mac, focus)
    expect((await detailsOf(mac, id))!.deliveries.schedule).toEqual({
      ...{ state: 'conflict', group: 'schedule' },
    })
    expect(focus.rows.get(id)!.values.scheduled_on).toBe(tomorrow)
  })

  test('the confirmation of an own change does not make the card out of date', async () => {
    const focus = fakeFocus()
    focus.online = false
    const mac = device('mac', focus)
    const { taskId } = await add(mac, 'Анкета')
    const card = await show(mac, edits([taskId, { day: monday }]))
    focus.online = true
    await sync(mac, focus)
    const whole = { kind: 'edit' as const, tasks: card.tasks.map(({ task }) => ({ task })) }
    expect(proposalStatus(stateOf(await mac.applyProposal(proposal, whole)))).toBe('applied')
  })

  test('the same card applied on both ends with one change', async () => {
    const { focus, mac, other, taskId, id } = await pair()
    const asked = edits([taskId, { day: monday, mark: 'done' }])
    stateOf(await applyAll(mac, asked))
    stateOf(await applyAll(other, asked))
    await sync(mac, focus)
    await sync(other, focus)
    await sync(mac, focus)
    for (const tasks of [mac, other])
      await expect
        .poll(async () => {
          const shown = (await detailsOf(tasks, id))!
          return [shown.scheduledOn, shown.completed, shown.delivery.state]
        })
        .toEqual([monday, true, 'confirmed'])
  })

  test('the other one shows what was applied, and takes back only a deletion', async () => {
    const { focus, mac, other, taskId } = await pair()
    const asked = edits([taskId, { title: 'Ответы', day: monday }])
    const { result } = stateOf(await applyAll(mac, asked))
    await sync(mac, focus)
    await sync(other, focus)
    const heard = await other.readProposal(proposal, result)
    expect(await other.showChange(proposal, asked, heard)).toMatchObject({
      tasks: [{ title: 'Ответы', before: null, edit: { day: monday } }],
    })
    expect(await other.undoProposal(proposal, result)).toEqual({ problem: undoElsewhereProblem })

    const deleting = proposalId(message, 'call_2')
    await show(mac, { kind: 'delete', tasks: [taskId] }, deleting)
    const accepted = { kind: 'delete' as const, tasks: [taskId], stopSession: false }
    const gone = stateOf(await mac.applyProposal(deleting, accepted))
    await sync(mac, focus)
    await sync(other, focus)
    stateOf(await other.undoProposal(deleting, gone.result))
    await sync(other, focus)
    expect((await all(other)).map(({ title }) => title)).toEqual(['Ответы'])
  })

  test('the same subtasks from both are one set', async () => {
    const { focus, mac, other, taskId } = await pair()
    const asked = { kind: 'subtasks' as const, task: taskId, titles: ['Раз', 'Два'] }
    const subtasks = asked.titles.map((title, index) => ({ index, title }))
    await show(mac, asked)
    await show(other, asked)
    const applied = stateOf(await mac.applyProposal(proposal, { kind: 'subtasks', subtasks }))
    stateOf(await other.applyProposal(proposal, { kind: 'subtasks', subtasks }))
    await sync(mac, focus)
    await sync(other, focus)
    await sync(mac, focus)
    for (const tasks of [mac, other])
      await expect
        .poll(async () => outline(await all(tasks)))
        .toEqual(['Анкета', 'Анкета › Раз', 'Анкета › Два'])
    // A third one has them before the service tells of the decision.
    const third = device('third', focus)
    await sync(third, focus)
    expect((await third.readProposal(proposal, null)).result).toEqual(applied.result)
  })
})

test('what the model has wrong is told by the name of the task', async () => {
  const tasks = open(accountA)
  const { taskId } = await add(tasks, 'Анкета', null)
  const unknown = randomUUID()
  const label = randomUUID()
  const wrong = edits(
    [unknown, { day: monday }],
    [taskId, { title: ' ', time: '10:00', project: unknown, add_labels: [label] }],
  )
  expect(await tasks.checkChange(proposal, wrong)).toEqual([
    `Задачи ${unknown} нет. Возьми id из результата find_tasks.`,
    `${taskId}: title: Введите название задачи.`,
    `${taskId}: time: Время без дня не бывает.`,
    `${taskId}: project: Проект не найден. Выберите другой.`,
    `${taskId}: add_labels: Метки ${label} нет.`,
  ])
  const twice = edits([taskId, { day: today }], [taskId, { day: monday }])
  expect(await tasks.checkChange(proposal, twice)).toHaveLength(1)
  expect(await tasks.checkChange(proposal, edits([taskId, { day: null }]))).toEqual([
    allAlreadyProblem,
  ])
  // What is so already is left out, and two changes of one task are one row.
  const other = await add(tasks, 'Лекция', monday)
  const mixed = edits(
    [other.taskId, { day: monday }],
    [taskId, { day: monday }],
    [taskId, { priority: 'high' }],
  )
  const card = await show(tasks, mixed)
  expect(card.tasks.map(({ title, edit }) => [title, edit])).toEqual([
    ['Анкета', { day: monday, priority: 'high' }],
  ])
  expect(isMove(card)).toBe(false)
  const names = { project: () => 'Входящие', label: () => 'важное' }
  expect(editRows(card.tasks[0]!, names)).toEqual([
    { label: 'Приоритет', before: 'Без приоритета', after: 'Высокий' },
  ])
})
