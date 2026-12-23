import type { RefusalReason } from './task-schema.ts'
import type { StoredValue } from './task-tables.ts'

// The results of the time tools (spec #142, «Данные»): what a finished session counted. A result is
// written once and never changes. Pure: no database, no platform. `@steady/task-sync/time-results`
// exports it for every client.

/** `timer` is only of earlier results: no client starts it. */
export type TimeTool = 'pomodoro' | 'stopwatch' | 'timer'

const toolNames = { pomodoro: 'Помодоро', stopwatch: 'Секундомер', timer: 'Таймер' } as const

/** What a tool is called: «Секундомер». */
export const timeToolName = (tool: TimeTool): string => toolNames[tool]

/** A part of a session; a pause is what is between two of them. The moments are ISO 8601 in UTC. */
export type TimeSegment = { kind: 'work' | 'break'; startedAt: string; endedAt: string }

/** What a finished session keeps, before the space gives it an id. */
export type FinishedSession = {
  session: string
  tool: TimeTool
  /** The task, its occurrence and its last known title; null for a session without a task. */
  owner: { task: string; occurrence: string | null; title: string } | null
  /** The moments the session began and ended, with the pauses in it: ISO 8601 in UTC. */
  startedAt: string
  endedAt: string
  /** The IANA name of the zone the session began in; its days are the ones of this zone. */
  timeZone: string
  /** The time of work in whole seconds, without pauses and breaks. */
  activeSeconds: number
  fullPomodoros: number
  endReason: 'stopped' | 'owner_completed' | 'finished'
  /** The settings a pomodoro was started with; null for another tool. */
  plan: Readonly<Record<string, unknown>> | null
  segments: readonly TimeSegment[]
}

export type TimeResult = FinishedSession & {
  id: string
  /** Why Focus finally refused it; it stays on this device. Null for any other result. */
  refused: RefusalReason | null
}

/** Which results `TaskSpace.watchTimeResults` gives; without a part, whatever it is. */
export type TimeResultsFilter = {
  /** The id of the task, for all its occurrences and without its subtasks. */
  task?: string
  /** The ISO 8601 moments a result has some time between. */
  from?: string
  until?: string
  /** The most results to give, the last ones. */
  limit?: number
}

/** A row of `time_tool_results` with why Focus refused it. */
export type TimeResultRow = Record<string, StoredValue> & { id: string }

/** A result as `time_tool_results` stores it, without `id` and `owner_id`. */
export function storedResult(result: FinishedSession): Record<string, StoredValue> {
  const { owner, plan, segments } = result
  return {
    session_id: result.session,
    tool: result.tool,
    task_id: owner?.task ?? null,
    occurrence_id: owner?.occurrence ?? null,
    task_title: owner?.title ?? null,
    started_at: result.startedAt,
    ended_at: result.endedAt,
    time_zone: result.timeZone,
    active_seconds: result.activeSeconds,
    full_pomodoros: result.fullPomodoros,
    end_reason: result.endReason,
    plan: plan && JSON.stringify(plan),
    segments: JSON.stringify(
      segments.map(({ kind, startedAt, endedAt }) => ({
        kind,
        started_at: startedAt,
        ended_at: endedAt,
      })),
    ),
  }
}

/** A moment to milliseconds: PowerSync gives microseconds, which not every engine parses. */
const moment = (value: unknown) => String(value).replace(/(\.\d{3})\d+/, '$1')

export function readResult(row: TimeResultRow): TimeResult {
  const text = (name: string) => (row[name] ?? null) as string | null
  const task = text('task_id')
  const segments = JSON.parse(text('segments') ?? '[]') as Record<string, string>[]
  return {
    id: row.id,
    session: text('session_id') ?? '',
    tool: text('tool') as TimeTool,
    owner:
      task === null
        ? null
        : { task, occurrence: text('occurrence_id'), title: text('task_title') ?? '' },
    startedAt: moment(row.started_at),
    endedAt: moment(row.ended_at),
    timeZone: text('time_zone') ?? 'UTC',
    activeSeconds: Number(row.active_seconds ?? 0),
    fullPomodoros: Number(row.full_pomodoros ?? 0),
    endReason: text('end_reason') as TimeResult['endReason'],
    plan: JSON.parse(text('plan') ?? 'null') as TimeResult['plan'],
    segments: segments.map(({ kind, started_at: start, ended_at: end }) => ({
      kind: kind as TimeSegment['kind'],
      startedAt: moment(start),
      endedAt: moment(end),
    })),
    refused: text('refused') as RefusalReason | null,
  }
}

/** The active time of a result in its history: «7 мин», «Меньше минуты». */
export function activeTimeLabel({ activeSeconds }: Pick<TimeResult, 'activeSeconds'>): string {
  return activeSeconds < 60 ? 'Меньше минуты' : `${Math.floor(activeSeconds / 60)} мин`
}
