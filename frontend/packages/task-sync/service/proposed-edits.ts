import type { Transaction } from '@powersync/common'

import { readTaskReference, type TaskReference } from '../model/asked-tasks.ts'
import { proposedTaskIds } from '../model/derived-id.ts'
import { chosenProjectProblem } from '../model/project.ts'
import {
  mostProposed,
  type ProposalAnswer,
  type ProposalResult,
  type ProposalState,
  type ProposedChange,
  type ShownChanges,
} from '../model/proposal.ts'
import {
  allAlreadyProblem,
  editedElsewhere,
  elsewhere,
  editedValues,
  editProblem,
  editProblems,
  isAsLeft,
  isAsShown,
  isDayAlone,
  isAlreadySo,
  joinedEdits,
  lockedProblem,
  readCardTask,
  readEditedTask,
  sharedValues,
  subtasksChangedProblem,
  tasksChangedProblem,
  tasksStaleProblem,
  undoElsewhereProblem,
  withChosenDay,
  type AcceptedDeletion,
  type AcceptedEdits,
  type AcceptedSubtasks,
  type AskedDeletion,
  type AskedEdits,
  type AskedSubtasks,
  type CardTask,
  type EditedTask,
  type EditsApplied,
  type ProposedEdits,
  type SubtasksAdded,
  type TaskEdit,
  type TaskMark,
  type TaskValues,
  type TasksDeleted,
} from '../model/proposed-edits.ts'
import { restoreProblem } from '../model/subtask.ts'
import { isDeleted } from '../model/task-lists.ts'
import { refusalOf } from '../model/task-refusal.ts'
import { parsePlannedTime } from '../model/task-row.ts'
import { normalTitle, titleProblem } from '../model/task-title.ts'
import { sessionOwnerProblem } from '../model/time-session.ts'
import type { AssignableCatalog, ReferredTask } from './assistant-reads.ts'
import { isAppliedHere, wrong, type Checked, type Decisions } from './decisions.ts'

type Kinds = 'edit' | 'subtasks' | 'delete'
type Shown = Pick<ShownChanges, Kinds>
type Applied = { edit: EditsApplied; subtasks: SubtasksAdded; delete: TasksDeleted }

/** What the commands of a space write, all in the transaction of one decision. Each refuses what they refuse. */
export type TaskWrites = {
  /** One group of the task `task`; `values` are the ones of its row. */
  change(
    task: string,
    group: 'title' | 'priority' | 'note' | 'project' | 'deleted',
    values: Record<string, string | null>,
  ): Promise<void>
  /** The day of an occurrence, and the time of a one-off one. */
  schedule(
    occurrence: string,
    schedule: { day: string | null; plannedTime: number | null },
  ): Promise<void>
  /** Moves an occurrence of a series, also of one that ended, from `now` to `day`: its time is of the rule. */
  move(move: { occurrence: string; now: string | null; day: string | null }): Promise<void>
  label(task: string, label: string, given: boolean): Promise<void>
  /** `at` is the moment of a mark that is done. */
  mark(occurrence: string, mark: TaskMark, at: string): Promise<void>
  addChild(parent: string, child: { title: string; id: string; at: Date }): Promise<void>
  /** Ends the session of a task that goes to «Удалённые», with its time kept. */
  stopSession(): Promise<void>
}

export type EditPorts = {
  readTasks(
    tx: Pick<Transaction, 'getAll' | 'getOptional'>,
    references: readonly TaskReference[],
  ): Promise<(ReferredTask | null)[]>
  /** The tasks the session of a time tool is of: its own one, and the parent of a subtask. */
  sessionTasks(tx: Transaction): Promise<string[]>
  /** Runs a transaction that may change tasks and end the session. */
  writeInTurn<T>(command: (tx: Transaction, writes: TaskWrites) => Promise<T>): Promise<T>
}

type Ports = EditPorts & {
  now: () => Date
  readChoices(tx: Pick<Transaction, 'getAll'>): Promise<AssignableCatalog>
  removeTask(tx: Transaction, task: string): Promise<void>
}

const missing = (task: string) => `Задачи ${task} нет. Возьми id из результата find_tasks.`
const nothingChosenProblem = 'Выберите хотя бы одну задачу.'
const taskIdOf = ({ task }: { task: string }) => readTaskReference(task)!.task

/** Thrown to leave a transaction as it was, with the answer to the user. */
class Refused extends Error {
  readonly answer: ProposalAnswer
  constructor(answer: ProposalAnswer) {
    super('Refused')
    this.answer = answer
  }
}

/** Carries out what `run` does for each task in turn; what refuses one of several is told with its title. */
async function forEach<Task extends { title: string }>(
  tasks: readonly Task[],
  run: (task: Task) => Promise<unknown>,
) {
  const told = ({ title }: Task, problem: string) =>
    new Refused({ problem: tasks.length > 1 ? `«${title}»: ${problem}` : problem })
  for (const task of tasks)
    try {
      await run(task)
    } catch (error) {
      if (error instanceof Refused) {
        const { answer } = error
        throw 'problem' in answer ? told(task, answer.problem) : error
      }
      const problem = refusalOf(error)
      throw problem === null ? error : told(task, problem)
    }
}

/** The Proposals that change tasks which are there: their values, their subtasks and their deletion (#338). */
export function openProposedEdits(
  decisions: Decisions,
  { readTasks, sessionTasks, writeInTurn, now, readChoices, removeTask }: Ports,
) {
  const { stored, shownOf, keepShown, decide } = decisions
  type Reading = Pick<Transaction, 'getAll' | 'getOptional'>
  /** The tasks by their names as they are now, in the same order; null for one that is gone. */
  async function readNamed(tx: Reading, names: readonly string[]) {
    const references = names.map(readTaskReference)
    const known = references.filter((reference) => reference !== null)
    const read = known.length === 0 ? [] : await readTasks(tx, known)
    return references.map((reference) => (reference ? read[known.indexOf(reference)]! : null))
  }

  /** One change for each occurrence, whatever it is called, with the occurrence; or what is wrong. */
  async function readAsked(tx: Reading, { tasks }: AskedEdits) {
    const read = await readNamed(
      tx,
      tasks.map(({ task }) => task),
    )
    const edits = new Map<string, { task: string; edit: TaskEdit; now: ReferredTask }>()
    const problems: string[] = []
    for (const [index, { task, edit }] of tasks.entries()) {
      const now = read[index]
      if (!now) {
        problems.push(missing(task))
        continue
      }
      const { id } = now.item
      const same = edits.get(id)
      const joined = same ? joinedEdits(same.edit, edit) : edit
      if (joined) edits.set(id, { task, edit: joined, now })
      else problems.push(`${task}: одно значение названо дважды.`)
    }
    return { edits: [...edits.values()], problems }
  }

  async function checkEdits(tx: Transaction, asked: AskedEdits): Promise<Checked> {
    const { edits, problems } = await readAsked(tx, asked)
    if (edits.length > mostProposed) return wrong(`Не больше ${mostProposed} задач за раз.`)
    const catalog = await readChoices(tx)
    const series = new Map<string, string>()
    for (const { task, edit, now } of edits) {
      problems.push(...editProblems(edit, now, catalog).map((problem) => `${task}: ${problem}`))
      if (!now.item.series) continue
      const { taskId } = now.item
      const shared = sharedValues(edit)
      if ((series.get(taskId) ?? shared) !== shared)
        problems.push(
          `${task}: у дней одного повтора общие название, проект, приоритет, метки и заметка.`,
        )
      series.set(taskId, shared)
    }
    if (problems.length > 0) return wrong(...problems)
    const left = edits.filter(({ edit, now }) => !isAlreadySo(edit, now))
    if (left.length === 0) return wrong(allAlreadyProblem)
    const tasks = left.map(({ edit, now }) =>
      readEditedTask({ asked: edit, known: null }, now, catalog)!,
    )
    return { shown: { kind: 'edit', tasks }, problems }
  }

  async function checkDeletion(tx: Transaction, { tasks: names }: AskedDeletion): Promise<Checked> {
    const read = await readNamed(tx, names)
    const problems = read.flatMap((now, index) => (now ? [] : [missing(names[index]!)]))
    if (problems.length > 0) return wrong(...problems)
    const there = new Map(read.map((now) => [now!.item.taskId, now!]))
    const tasks = [...there.values()]
      // A subtask goes with its task.
      .filter(({ item }) => !item.parent || !there.has(item.parent.taskId))
      .map((now) => readCardTask('delete', null, now)!)
    const locked = tasks.flatMap(({ task, problem }) => (problem ? [`${task}: ${problem}`] : []))
    return locked.length > 0 ? wrong(...locked) : { shown: { kind: 'delete', tasks }, problems }
  }

  async function checkSubtasks(tx: Transaction, asked: AskedSubtasks): Promise<Checked> {
    const [now] = await readNamed(tx, [asked.task])
    const parent = readCardTask('subtasks', null, now ?? null)
    if (!parent) return wrong(missing(asked.task))
    const problems = asked.titles.flatMap((title, index) => {
      const problem = titleProblem(title)
      return problem ? [`titles[${index}]: ${problem}`] : []
    })
    if (parent.problem) problems.unshift(`task: ${parent.problem}`)
    if (problems.length > 0) return wrong(...problems)
    return { shown: { kind: 'subtasks', parent, titles: asked.titles.map(normalTitle) }, problems }
  }

  /**
   * What the card shows. While it waits, the tasks are read anew each time: `apply` goes by what it shows. A
   * declined one stays as it was.
   */
  async function show<Asked extends AskedEdits | AskedSubtasks | AskedDeletion>(
    tx: Transaction,
    proposal: string,
    asked: Asked,
    result: ProposalResult | null,
    readAnew: (kept: Shown[Asked['kind']]) => Promise<ProposedChange>,
  ): Promise<ProposedChange | null> {
    const kept = await shownOf<Asked['kind']>(tx, proposal, asked.kind)
    if (!kept) {
      // Another device has declined it: its tasks are read as they are now, if they are there.
      const checked = await check(tx, asked)
      return checked.shown
    }
    if (result) return kept
    const shown = await readAnew(kept)
    await keepShown(tx, proposal, shown)
    return shown
  }
  async function showEdits(
    tx: Transaction,
    proposal: string,
    asked: AskedEdits,
    result: ProposalResult | null,
  ) {
    if (result?.status === 'applied' && 'changed' in result) {
      const kept = (await isAppliedHere(decisions, tx, proposal))
        ? await shownOf(tx, proposal, 'edit')
        : null
      return kept
        ? { kind: 'edit' as const, tasks: appliedIn(kept, result) }
        : editedElsewhere(result)
    }
    return show(tx, proposal, asked, result, async ({ tasks }) => {
      const read = await readNamed(
        tx,
        tasks.map(({ task }) => task),
      )
      const catalog = await readChoices(tx)
      return {
        kind: 'edit',
        tasks: tasks.map((known, index) =>
          readEditedTask({ asked: known.asked, known }, read[index] ?? null, catalog)!,
        ),
      }
    })
  }
  async function showDeletion(
    tx: Transaction,
    proposal: string,
    asked: AskedDeletion,
    result: ProposalResult | null,
  ) {
    if (result?.status === 'applied' && 'deleted' in result) {
      const kept = await shownOf(tx, proposal, 'delete')
      const tasks = result.deleted.map(
        (deleted) => kept?.tasks.find(({ task }) => task === deleted.id) ?? elsewhere(deleted),
      )
      return { kind: 'delete' as const, tasks }
    }
    return show(tx, proposal, asked, result, async ({ tasks }) => {
      const read = await readNamed(
        tx,
        tasks.map(({ task }) => task),
      )
      return {
        kind: 'delete',
        tasks: tasks.map((known, index) => readCardTask('delete', known, read[index] ?? null)!),
      }
    })
  }
  async function showSubtasks(
    tx: Transaction,
    proposal: string,
    asked: AskedSubtasks,
    result: ProposalResult | null,
  ) {
    if (result?.status === 'applied' && 'added' in result) {
      const kept = await shownOf(tx, proposal, 'subtasks')
      const parent = kept?.parent ?? elsewhere(result.parent)
      return {
        kind: 'subtasks' as const,
        ...{ parent, titles: result.added.map((each) => each.title) },
      }
    }
    return show(tx, proposal, asked, result, async ({ parent, titles }) => {
      const [now] = await readNamed(tx, [parent.task])
      return { kind: 'subtasks', titles, parent: readCardTask('subtasks', parent, now ?? null)! }
    })
  }

  /** The tasks of a card that were changed, with what the user has corrected. */
  const appliedIn = ({ tasks }: ProposedEdits, { changed }: EditsApplied): EditedTask[] =>
    changed.flatMap(({ id, day }) => {
      const task = tasks.find((each) => each.task === id)
      return task ? [{ ...task, edit: withChosenDay(task, day) }] : []
    })

  /** Runs the transaction of a decision: nothing is written unless all of it is. */
  async function decided(run: (tx: Transaction, writes: TaskWrites) => Promise<ProposalAnswer>) {
    try {
      return await writeInTurn(run)
    } catch (error) {
      if (error instanceof Refused) return error.answer
      const problem = refusalOf(error)
      if (problem === null) throw error
      return { problem }
    }
  }
  /** Applies what is still as the card shows it, unless the Proposal is decided already. */
  const applying = <Kind extends keyof Shown>(
    proposal: string,
    kind: Kind,
    carryOut: (tx: Transaction, shown: Shown[Kind], writes: TaskWrites) => Promise<Applied[Kind]>,
  ) =>
    decided(async (tx, writes) => {
      const own = await stored(tx, proposal)
      if (own?.result) return { state: own }
      const shown = await shownOf(tx, proposal, kind)
      if (!shown) return { stale: tasksStaleProblem }
      const result = await carryOut(tx, shown, writes)
      return { state: await decide(tx, proposal, result) }
    })
  /** The tasks as they are now, each still as its card shows it. */
  async function readAsShown<Task extends CardTask>(
    tx: Transaction,
    kind: keyof Shown,
    tasks: readonly Task[],
  ) {
    if (tasks.length === 0) throw new Refused({ problem: nothingChosenProblem })
    const read = await readNamed(
      tx,
      tasks.map(({ task }) => task),
    )
    return tasks.map((task, index) => {
      const now = read[index] ?? null
      // One whose project went to the archive looks the same, but takes no changes.
      const isLocked = !now || task.problem !== null || lockedProblem(now, kind) !== null
      if (isLocked || !isAsShown(kind, task, now)) throw new Refused({ stale: tasksStaleProblem })
      return { ...task, now }
    })
  }
  /** The ones the session is of go last: once it ends, nothing else can fail but the file itself. */
  async function sessionLast<Task extends { task: string }>(tx: Transaction, tasks: Task[]) {
    const working = await sessionTasks(tx)
    const isWorking = (task: Task) => Number(working.includes(taskIdOf(task)))
    return [...tasks].sort((a, b) => isWorking(a) - isWorking(b))
  }

  const minutesOf = (time: string | null) => (time === null ? null : parsePlannedTime(time))

  /** Writes the day and the time that `edit` changes; `values` are the new ones. */
  async function writeSchedule(
    writes: TaskWrites,
    now: ReferredTask,
    edit: TaskEdit,
    { day, time }: Pick<TaskValues, 'day' | 'time'>,
  ) {
    const { id: occurrence, scheduledOn } = now.item
    if (isDayAlone(edit, now)) return writes.move({ occurrence, now: scheduledOn, day })
    if (edit.day === undefined && edit.time === undefined) return
    await writes.schedule(occurrence, { day, plannedTime: minutesOf(time) })
  }
  /** Writes the values of the task itself that `edit` has; `values` are the new ones. */
  async function writeValues(writes: TaskWrites, task: string, edit: TaskEdit, values: TaskValues) {
    const { title, priority, project, note } = values
    if (edit.title !== undefined) await writes.change(task, 'title', { title })
    if (edit.priority !== undefined) await writes.change(task, 'priority', { priority })
    if (edit.project !== undefined) await writes.change(task, 'project', { project_id: project })
    if (edit.note !== undefined || edit.add_to_note !== undefined)
      await writes.change(task, 'note', { note })
  }

  const applyEdits = (proposal: string, { tasks: accepted }: AcceptedEdits) =>
    applying(proposal, 'edit', async (tx, { tasks }, writes) => {
      const chosen = await readAsShown(
        tx,
        'edit',
        accepted.flatMap(({ task: name, day }) => {
          const task = tasks.find(({ task }) => task === name)
          return task ? [{ ...task, edit: withChosenDay(task, day) }] : []
        }),
      )
      const catalog = await readChoices(tx)
      const isThere = (label: string) => catalog.labels.some(({ id }) => id === label)
      if (chosen.some(({ edit }) => !(edit.add_labels ?? []).every(isThere)))
        throw new Refused({ stale: tasksStaleProblem })
      await forEach(chosen, async ({ edit, before, now }) => {
        const problem = editProblem(edit, now, catalog)
        if (problem !== null) throw new Refused({ problem })
        const { taskId } = now.item
        const values = editedValues(before!, edit)
        await writeSchedule(writes, now, edit, values)
        await writeValues(writes, taskId, edit, values)
        for (const label of edit.remove_labels ?? []) await writes.label(taskId, label, false)
        for (const label of edit.add_labels ?? []) await writes.label(taskId, label, true)
      })
      const at = now().toISOString()
      const marked = chosen.filter(({ edit }) => edit.mark)
      await forEach(await sessionLast(tx, marked), ({ edit, now }) =>
        writes.mark(now.item.id, edit.mark!, at),
      )
      return {
        status: 'applied',
        changed: chosen.map(({ task: id, title: before, edit: { title, ...edit } }) => ({
          ...{ id, title: title ?? before },
          ...edit,
        })),
      }
    })

  const applyDeletion = (proposal: string, { tasks: names, stopSession }: AcceptedDeletion) =>
    applying(proposal, 'delete', async (tx, shown, writes) => {
      const chosen = await readAsShown(
        tx,
        'delete',
        shown.tasks.filter(({ task }) => names.includes(task)),
      )
      const working = await sessionTasks(tx)
      const isWorking = chosen.some(({ now: { item } }) => working.includes(item.taskId))
      if (isWorking && !stopSession) throw new Refused({ problem: sessionOwnerProblem })
      const deletedAt = now().toISOString()
      await forEach(chosen, ({ now }) =>
        writes.change(now.item.taskId, 'deleted', { deleted_at: deletedAt }),
      )
      await keepShown(tx, proposal, { ...shown, deletedAt })
      if (isWorking) await writes.stopSession()
      return {
        status: 'applied',
        deleted: chosen.map(({ task: id, title }) => ({ id, title })),
      }
    })

  const applySubtasks = (proposal: string, { subtasks }: AcceptedSubtasks) =>
    applying(proposal, 'subtasks', async (tx, { parent }, writes) => {
      const [task] = await readAsShown(tx, 'subtasks', subtasks.length > 0 ? [parent] : [])
      const { taskId } = task!.now.item
      const started = now().getTime()
      const added: { id: string; title: string }[] = []
      for (const [place, { index, title: entered }] of subtasks.entries()) {
        const problem = titleProblem(entered)
        if (problem) throw new Refused({ problem })
        const title = normalTitle(entered)
        const { task: id } = proposedTaskIds(proposal, index)
        // They stay in the order of the card.
        await writes.addChild(taskId, { title, id, at: new Date(started + place) })
        added.push({ id, title })
      }
      return { status: 'applied', parent: { id: taskId, title: task!.title }, added }
    })

  /** Takes back what is still as the Proposal has left it, and it waits for the user again. */
  const undoing = <Kind extends keyof Applied>(
    proposal: string,
    stateOf: (tx: Transaction) => Promise<ProposalState>,
    takeBack: (tx: Transaction, result: Applied[Kind], writes: TaskWrites) => Promise<void>,
  ) =>
    decided(async (tx, writes) => {
      const state = await stateOf(tx)
      if (state.result?.status !== 'applied') return { state }
      await takeBack(tx, state.result as Applied[Kind], writes)
      return { state: await decide(tx, proposal, null) }
    })
  const changed = () => new Refused({ problem: tasksChangedProblem })

  type StateOf = (tx: Transaction) => Promise<ProposalState>
  const undoEdits = (proposal: string, stateOf: StateOf) =>
    undoing<'edit'>(proposal, stateOf, async (tx, result, writes) => {
      const shown = (await isAppliedHere(decisions, tx, proposal))
        ? await shownOf(tx, proposal, 'edit')
        : null
      if (!shown) throw new Refused({ problem: undoElsewhereProblem })
      const applied = appliedIn(shown, result)
      const read = await readNamed(
        tx,
        applied.map(({ task }) => task),
      )
      const tasks = applied.map((task, index) => {
        const now = read[index]
        if (!now || isDeleted(now.item) || !isAsLeft(task, now)) throw changed()
        return { ...task, before: task.before!, now }
      })
      const { projects, labels } = await readChoices(tx)
      for (const { edit, before } of tasks)
        if (edit.project !== undefined && chosenProjectProblem(before.project, projects))
          throw new Refused({ problem: 'Прежний проект в архиве. Отменить нельзя.' })
      const working = await sessionTasks(tx)
      // The mark would end a session the user has begun since.
      if (
        tasks.some(
          ({ edit, before, now }) =>
            edit.mark && before.mark === 'done' && working.includes(now.item.taskId),
        )
      )
        throw new Refused({ problem: sessionOwnerProblem })
      await forEach(tasks, async ({ edit, before, now }) => {
        const { taskId } = now.item
        await writeSchedule(writes, now, edit, before)
        await writeValues(writes, taskId, edit, before)
        for (const label of edit.add_labels ?? []) await writes.label(taskId, label, false)
        // One that is gone since is not given again.
        for (const label of edit.remove_labels ?? [])
          if (labels.some((known) => known.id === label)) await writes.label(taskId, label, true)
      })
      const at = now().toISOString()
      await forEach(
        tasks.filter(({ edit }) => edit.mark),
        ({ before, markedAt, now }) => writes.mark(now.item.id, before.mark, markedAt ?? at),
      )
    })

  const undoDeletion = (proposal: string, stateOf: StateOf) =>
    undoing<'delete'>(proposal, stateOf, async (tx, { deleted }, writes) => {
      const { deletedAt = null } = (await shownOf(tx, proposal, 'delete')) ?? {}
      const read = await readNamed(
        tx,
        deleted.map(({ id }) => id),
      )
      for (const [index, now] of read.entries()) {
        const { title } = deleted[index]!
        if (!now) throw new Refused({ problem: `Задачи «${title}» больше нет.` })
        const { item } = now
        // One that is back already has what «Отменить» is for.
        if (item.deletedAt === null) continue
        // The user has deleted it anew since.
        if (deletedAt !== null && Date.parse(item.deletedAt) !== Date.parse(deletedAt))
          throw changed()
        const problem = restoreProblem(item)
        if (problem) throw new Refused({ problem })
        await writes.change(item.taskId, 'deleted', { deleted_at: null })
      }
    })

  const undoSubtasks = (proposal: string, stateOf: StateOf) =>
    undoing<'subtasks'>(proposal, stateOf, async (tx, { added }) => {
      const ids = added.map(({ id }) => id)
      const working = await sessionTasks(tx)
      if (ids.some((id) => working.includes(id)))
        throw new Refused({ problem: sessionOwnerProblem })
      const rows = await tx.getAll<{ id: string; is_used: number }>(
        `SELECT t.id, EXISTS (SELECT 1 FROM task_occurrences o WHERE o.task_id = t.id AND o.completed = 1)
            OR EXISTS (SELECT 1 FROM time_tool_results r WHERE r.task_id = t.id)
            OR t.pomodoro_plan IS NOT NULL AS is_used
          FROM tasks t WHERE t.id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(ids)],
      )
      const read = await readNamed(tx, ids)
      for (const { id, is_used: isUsed } of rows) {
        // One the user has only deleted is no reason to refuse.
        const now = read[ids.indexOf(id)]
        const { title } = added[ids.indexOf(id)]!
        const isTouched = now?.item.title !== title || now.note || now.item.labels.length > 0
        if (isUsed === 1 || isTouched) throw new Refused({ problem: subtasksChangedProblem })
      }
      for (const { id } of rows) await removeTask(tx, id)
    })

  /** What is wrong in what the model asks, or what the card shows from now on. */
  function check(
    tx: Transaction,
    change: AskedEdits | AskedSubtasks | AskedDeletion,
  ): Promise<Checked> {
    if (change.kind === 'edit') return checkEdits(tx, change)
    return change.kind === 'delete' ? checkDeletion(tx, change) : checkSubtasks(tx, change)
  }

  return {
    check,
    /** See `ProposalCommands.showChange`. */
    show(
      tx: Transaction,
      proposal: string,
      change: AskedEdits | AskedSubtasks | AskedDeletion,
      result: ProposalResult | null,
    ): Promise<ProposedChange | null> {
      if (change.kind === 'edit') return showEdits(tx, proposal, change, result)
      return change.kind === 'delete'
        ? showDeletion(tx, proposal, change, result)
        : showSubtasks(tx, proposal, change, result)
    },
    apply(proposal: string, change: AcceptedEdits | AcceptedSubtasks | AcceptedDeletion) {
      if (change.kind === 'edit') return applyEdits(proposal, change)
      return change.kind === 'delete'
        ? applyDeletion(proposal, change)
        : applySubtasks(proposal, change)
    },
    undo: { changed: undoEdits, deleted: undoDeletion, added: undoSubtasks },
    /** The subtasks of a Proposal that are there, whoever has added them; null without any. */
    async addedOf(tx: Reading, ids: readonly string[]): Promise<SubtasksAdded | null> {
      const read = await readNamed(tx, ids)
      const there = read.flatMap((now) => (now?.item.parent ? [now.item] : []))
      const parent = there[0]?.parent
      return parent
        ? {
            status: 'applied',
            parent: { id: parent.taskId, title: parent.title },
            added: there.map(({ taskId: id, title }) => ({ id, title })),
          }
        : null
    },
  }
}
