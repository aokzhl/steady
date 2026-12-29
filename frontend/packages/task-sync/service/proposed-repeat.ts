import type { Transaction } from '@powersync/common'

import { readTaskReference, type TaskReference } from '../model/asked-tasks.ts'
import { occurrenceId, type SeriesSource } from '../model/derived-id.ts'
import {
  goneProblem,
  isRepeatAsShown,
  planRepeat,
  repeatChangedProblem,
  repeatedOf,
  repeatElsewhere,
  repeatStaleProblem,
  repeatUsedProblem,
  sourceOfChange,
  stoppedRule,
  undoElsewhereProblem,
  type AskedRepeat,
  type LeftRepeat,
  type OwnSchedule,
  type ProposalResult,
  type ProposedRepeat,
  type RepeatApplied,
} from '../model/proposal.ts'
import { readRule, storedRule, type Recurrence, type Repeat } from '../model/recurrence.ts'
import { isDeleted, type TaskListItem } from '../model/task-lists.ts'
import { parsePlannedTime } from '../model/task-row.ts'
import type { ReferredTask } from './assistant-reads.ts'
import {
  isAppliedHere,
  openDeciding,
  Refused,
  wrong,
  type Checked,
  type Decisions,
  type StateOf,
  type WriteInTurn,
} from './decisions.ts'

/** What the commands of a space write about the repeat of a task, all in the transaction of one decision. */
export type RepeatWrites = {
  /**
   * Changes the repeat from an occurrence on as «Расписание» does, see `TaskSpace.setSchedule`; its day is given only
   * for a task that begins to repeat, and `time` undefined leaves the one there is.
   */
  repeat(
    occurrence: string,
    change: { day?: string; repeat: Repeat | null; time: number | null | undefined },
  ): Promise<void>
  /** Changes the rule alone. */
  rule(task: string, before: Recurrence, rule: Recurrence): Promise<void>
  /** Puts back the text of a rule, null for none, and what an occurrence had of its own with it. */
  putRuleBack(
    task: string,
    rule: string | null,
    occurrence: { id: string; values: OwnSchedule } | null,
  ): Promise<void>
}

type Ports = {
  readTasks(
    tx: Pick<Transaction, 'getAll' | 'getOptional'>,
    references: readonly TaskReference[],
  ): Promise<(ReferredTask | null)[]>
  today: () => string
  writeInTurn: WriteInTurn
}

const missing = (task: string) => `task: задачи ${task} нет. Возьми id из результата find_tasks.`

/** The text of the rule a task has now; null for a one-off one. */
const ruleOf = ({ series, ended }: TaskListItem) => {
  const rule = (series ?? ended)?.rule
  return rule ? storedRule(rule) : null
}

/** The Proposal that changes how a task repeats (#339). */
export function openProposedRepeat(decisions: Decisions, { readTasks, today, writeInTurn }: Ports) {
  const { shownOf, keepShown } = decisions
  const { applying, undoing } = openDeciding(decisions, writeInTurn, repeatStaleProblem)

  /** What the card shows now, or why there is nothing to change; null without the task. */
  async function plan(tx: Transaction, asked: AskedRepeat) {
    const reference = readTaskReference(asked.task)
    if (!reference) return null
    const { task } = reference
    const read = async (source: SeriesSource) =>
      (await readTasks(tx, [{ task, source }]))[0]?.item ?? null
    const [named, current] = await readTasks(tx, [reference, { task, source: null }])
    if (!current) return null
    // The rule may give the named day no more.
    return planRepeat(
      asked,
      { named: (named ?? current).item, current: current.item, read },
      today(),
    )
  }

  async function check(tx: Transaction, asked: AskedRepeat): Promise<Checked> {
    const planned = await plan(tx, asked)
    if (!planned) return wrong(missing(asked.task))
    return 'kind' in planned ? { shown: planned, problems: [] } : wrong(planned.problem)
  }

  async function show(
    tx: Transaction,
    proposal: string,
    asked: AskedRepeat,
    result: ProposalResult | null,
  ): Promise<ProposedRepeat | null> {
    const kept = await shownOf(tx, proposal, 'repeat')
    if (result?.status === 'applied' && 'repeated' in result)
      return kept && (await isAppliedHere(decisions, tx, proposal))
        ? kept
        : repeatElsewhere(result, asked)
    if (!kept) return (await check(tx, asked)).shown as ProposedRepeat | null
    if (result) return kept
    const now = (await plan(tx, asked)) ?? { problem: goneProblem }
    const shown = 'kind' in now ? now : { ...kept, problem: now.problem }
    await keepShown(tx, proposal, shown)
    return shown
  }

  const ownSchedule = (tx: Transaction, occurrence: string) =>
    tx.getOptional<OwnSchedule>(
      'SELECT scheduled_on, planned_time FROM task_occurrences WHERE id = ?',
      [occurrence],
    )
  const currentOf = async (tx: Transaction, task: string) =>
    (await readTasks(tx, [{ task, source: null }]))[0]?.item ?? null

  const apply = (proposal: string) =>
    applying(proposal, 'repeat', async (tx, shown, writes): Promise<RepeatApplied> => {
      const now = await plan(tx, shown.asked)
      if (shown.problem !== null || !now || !('kind' in now) || !isRepeatAsShown(shown, now))
        throw new Refused({ stale: repeatStaleProblem })
      const { task, turn, from, last, repeat, asked } = shown
      const rule = readRule(shown.rule) ?? []
      const source = turn === 'ends' ? last : turn === 'changes' ? sourceOfChange(rule, now) : null
      const [at] = source ? await readTasks(tx, [{ task, source }]) : []
      // A day that nothing was done with has no row, and one the rule does not give is not there at all.
      const occurrence =
        turn === 'starts'
          ? (await currentOf(tx, task))!.id
          : source && (at?.item.id ?? occurrenceId(task, source))
      const before = occurrence && (await ownSchedule(tx, occurrence))
      if (!occurrence) await writes.rule(task, rule, stoppedRule(rule, from))
      else {
        const { time } = asked
        await writes.repeat(occurrence, {
          ...(turn === 'starts' && { day: from }),
          ...{ repeat, time: typeof time === 'string' ? parsePlannedTime(time) : time },
        })
      }
      const after = occurrence && (await ownSchedule(tx, occurrence))
      const isMoved = before && after && JSON.stringify(before) !== JSON.stringify(after)
      const left: LeftRepeat = {
        rule: ruleOf((await currentOf(tx, task))!),
        occurrence: isMoved ? { id: occurrence, before, after } : null,
      }
      await keepShown(tx, proposal, { ...shown, left })
      return { status: 'applied', repeated: repeatedOf(shown) }
    })

  const undo = (proposal: string, stateOf: StateOf) =>
    undoing<RepeatApplied>(proposal, stateOf, async (tx, _result, writes) => {
      const kept = (await isAppliedHere(decisions, tx, proposal))
        ? await shownOf(tx, proposal, 'repeat')
        : null
      if (!kept?.left) throw new Refused({ problem: undoElsewhereProblem })
      const { task, rule, left } = kept
      const now = await currentOf(tx, task)
      if (!now || isDeleted(now) || ruleOf(now) !== left.rule)
        throw new Refused({ problem: repeatChangedProblem })
      const { occurrence } = left
      const own = occurrence && (await ownSchedule(tx, occurrence.id))
      if (occurrence && JSON.stringify(own) !== JSON.stringify(occurrence.after))
        throw new Refused({ problem: repeatChangedProblem })
      // Nothing would be left of the days a one-off task had meanwhile.
      const used =
        rule === null &&
        (await tx.getOptional(
          `SELECT id FROM task_occurrences
            WHERE task_id = ? AND (source_on IS NOT NULL OR skipped = 1) LIMIT 1`,
          [task],
        ))
      if (used) throw new Refused({ problem: repeatUsedProblem })
      await writes.putRuleBack(
        task,
        rule,
        occurrence && { id: occurrence.id, values: occurrence.before },
      )
    })

  return { check, show, apply, undo }
}
