import type { RefusalReason, TaskDelivery } from './task-schema.ts'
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
  /** The task and its occurrence; null for a session without a task. */
  owner: { task: string; occurrence: string | null } | null
  /** The last known title of the task, or what a session without one is called; null for none. */
  title: string | null
  /** The moments the session began and ended, with the pauses in it: ISO 8601 in UTC. */
  startedAt: string
  endedAt: string
  /**
   * The zone the session began in, whose days are its days: the IANA name, or an offset where the device
   * tells no name. Another device may not know it.
   */
  timeZone: string
  fullPomodoros: number
  endReason: 'stopped' | 'owner_completed' | 'finished'
  /** The settings a pomodoro was started with; null for another tool. */
  plan: Readonly<Record<string, unknown>> | null
  segments: readonly TimeSegment[]
}

/** What of `TaskDelivery` a result may be: it never changes, so it never conflicts. */
export type ResultDelivery = Extract<
  TaskDelivery,
  { state: 'local' | 'confirmed' | 'pending' | 'signInRequired' | 'rejected' }
>

export type TimeResult = FinishedSession & {
  /** The one of the session: a session leaves one result, however many times it is written. */
  id: string
  /** The time of work in whole seconds, without pauses and breaks. */
  activeSeconds: number
  /** Why Focus finally refused it; it stays on this device. Null for any other result. */
  refused: RefusalReason | null
  /** How far it got on its way to Focus; `deliveryNote` tells it. */
  delivery: ResultDelivery
}

/** What the results of a space wait for, see `resultsQueueLabel`; nothing for the guest. */
export type ResultsQueue = {
  /** How many wait to be sent. */
  waiting: number
  /** Whether they wait for a sign-in. */
  signInRequired: boolean
  /** How many Focus finally refused: they stay on this device and are not sent again. */
  refused: number
}

/** «2 результата ожидают отправки»; null while none do. */
export function resultsQueueLabel({ waiting }: Pick<ResultsQueue, 'waiting'>): string | null {
  if (waiting === 0) return null
  const form = new Intl.PluralRules('ru').select(waiting)
  const words =
    form === 'one'
      ? 'результат ожидает'
      : form === 'few'
        ? 'результата ожидают'
        : 'результатов ожидают'
  return `${waiting} ${words} отправки`
}

/** Which results `TaskSpace.watchTimeResults` gives; without a part, whatever it is. */
export type TimeResultsFilter = {
  /** The id of the task, for all its occurrences and without its subtasks. */
  task?: string | undefined
  /** The ISO 8601 moments a result has some time between. */
  from?: string | undefined
  until?: string | undefined
  /** The most results to give, the last ones. */
  limit?: number | undefined
}

/**
 * A row of `time_tool_results` with why Focus refused it, and with `queued`: 1 while it waits in the upload
 * queue, 0 after it, and null for a guest, who has none.
 */
export type TimeResultRow = Record<string, StoredValue> & { id: string }

const ms = (iso: string) => Date.parse(iso)

/** The time of work in ms, without pauses and breaks. */
const workMs = (segments: readonly TimeSegment[]) =>
  segments
    .filter(({ kind }) => kind === 'work')
    .reduce((sum, { startedAt, endedAt }) => sum + ms(endedAt) - ms(startedAt), 0)

/** The time of work in whole seconds: of all the parts together, so none of them is cut off. */
export const activeSecondsOf = (segments: readonly TimeSegment[]) =>
  Math.floor(workMs(segments) / 1000)

/**
 * The segments and the end of a result with no moment before the one ahead of it. Focus finally refuses
 * any other, and the clock of a device may go back in between. What a segment lasted stays.
 */
function inOrder({ startedAt, endedAt, segments }: FinishedSession) {
  let last = ms(startedAt)
  const iso = (moment: number) => new Date(moment).toISOString()
  const ordered = segments.map(({ kind, ...segment }) => {
    const start = Math.max(last, ms(segment.startedAt))
    last = start + Math.max(0, ms(segment.endedAt) - ms(segment.startedAt))
    return { kind, startedAt: iso(start), endedAt: iso(last) }
  })
  return { segments: ordered, endedAt: iso(Math.max(last, ms(endedAt))) }
}

/** The most characters of a title, see `validTitle`. */
const longestTitle = 500
/** A title Focus stores: on both sides without spaces around it, and none instead of a blank one. */
const storedTitle = (title: string | null) =>
  [...(title ?? '').replaceAll('\0', '').trim()].slice(0, longestTitle).join('').trim() || null

/**
 * A result as `time_tool_results` stores it, without `id` and `owner_id`. Focus takes whatever comes from
 * here: `contracts/examples/time-tool-results.json` is what both agree on.
 */
export function storedResult(result: FinishedSession): Record<string, StoredValue> {
  const { owner, plan } = result
  const { segments, endedAt } = inOrder(result)
  return {
    session_id: result.session,
    tool: result.tool,
    task_id: owner?.task ?? null,
    occurrence_id: owner?.occurrence ?? null,
    task_title: storedTitle(result.title),
    started_at: result.startedAt,
    ended_at: endedAt,
    time_zone: /^[\w+:/-]{1,64}$/.test(result.timeZone) ? result.timeZone : 'UTC',
    active_seconds: activeSecondsOf(segments),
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

/** What a JSON text tells, null if it tells nothing: one unreadable result must not hide the others. */
function parsed(text: string | null): unknown {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return null
  }
}

function readDelivery({ refused, queued }: TimeResultRow, signInRequired: boolean): ResultDelivery {
  if (queued === null) return { state: 'local' }
  if (refused) return { state: 'rejected', reason: refused as RefusalReason }
  if (queued === 0) return { state: 'confirmed' }
  return { state: signInRequired ? 'signInRequired' : 'pending' }
}

/** `signInRequired` reports that the last upload found no session. */
export function readResult(row: TimeResultRow, signInRequired = false): TimeResult {
  const text = (name: string) => (row[name] ?? null) as string | null
  const task = text('task_id')
  const segments = parsed(text('segments'))
  return {
    id: row.id,
    session: text('session_id') ?? '',
    tool: text('tool') as TimeTool,
    owner: task === null ? null : { task, occurrence: text('occurrence_id') },
    title: text('task_title'),
    startedAt: moment(row.started_at),
    endedAt: moment(row.ended_at),
    timeZone: text('time_zone') ?? 'UTC',
    activeSeconds: Number(row.active_seconds ?? 0),
    fullPomodoros: Number(row.full_pomodoros ?? 0),
    endReason: text('end_reason') as TimeResult['endReason'],
    plan: parsed(text('plan')) as TimeResult['plan'],
    segments: (Array.isArray(segments) ? segments : []).map((segment: Record<string, string>) => ({
      kind: segment.kind as TimeSegment['kind'],
      startedAt: moment(segment.started_at),
      endedAt: moment(segment.ended_at),
    })),
    refused: text('refused') as RefusalReason | null,
    delivery: readDelivery(row, signInRequired),
  }
}

/** The active time of a result in its history: «7 мин», «Меньше минуты». */
export function activeTimeLabel({ activeSeconds }: Pick<TimeResult, 'activeSeconds'>): string {
  return activeSeconds < 60 ? 'Меньше минуты' : `${Math.floor(activeSeconds / 60)} мин`
}
