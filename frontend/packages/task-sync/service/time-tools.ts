import type { Transaction } from '@powersync/common'

import {
  afterRestart,
  applyCommand,
  firstAdjustment,
  isAdjustment,
  lastMoment,
  nextBoundary,
  sessionBusyProblem,
  sessionClock,
  shownSession,
  stageEnds,
  type ActiveSession,
  type ClockReading,
  type Applied,
  type Around,
  type OverRestart,
  type SessionAction,
  type SessionCommand,
  type SessionOwner,
  type SessionTool,
  type StageEnd,
  type TimeSession,
} from '../model/time-session.ts'
import type { PomodoroPlan } from '../model/pomodoro.ts'
import type { FinishedSession } from '../model/time-results.ts'
import { assertPlan, readPomodoroSettings, storeCycle } from './pomodoro-settings.ts'

export type SessionStart = {
  tool: SessionTool
  occurrence: string | null
  /** Only of a pomodoro: its settings for this run, null for the ones it has. */
  plan?: PomodoroPlan | null | undefined
  /** «Запомнить параметры для этой задачи». */
  remember?: boolean | undefined
  /**
   * With `remember`, `TaskDetails.revisions.pomodoroPlan` from when the user opened the settings: over a
   * change of another device made since, it is a conflict of them, and the session starts all the same.
   */
  basedOn?: number | undefined
}

/** The commands of the session of a space: one at a time, also while it is paused (Q15 (#136)). */
export type SessionCommands = {
  /**
   * Starts a tool for an occurrence, or without a task with null. A pomodoro goes by `plan` this time,
   * which `remember` also gives the task as its own in the same transaction; without it by the
   * `effectivePlan` of the task. The session keeps it whatever changes later. Refused with `sessionBusyProblem` while the space has a session, also a paused one, and for a
   * task that takes no changes.
   */
  startSession(start: SessionStart): Promise<void>
  /**
   * Carries out an action on the session with this id; `sessionActions` tells what there is to do. For
   * another session or none it does nothing, so a second press never reaches the one that was started
   * meanwhile. `stop` saves the time of work as a result and ends the session in one transaction; the
   * task stays open.
   *
   * What cannot be written stops the session in memory: it is on a pause from the moment of the action,
   * with all its time and `unsaved`, and the action is not done. The next one, or `saveSession`, writes
   * it first.
   */
  changeSession(session: string, action: SessionAction): Promise<void>
  /**
   * Changes what is left of the work interval of this session by whole minutes, `isAdjustment`, without a
   * stop. At nothing left the interval ends by hand: no full pomodoro, and the session waits (Q13 (#136)).
   * In any other stage it does nothing. The next change is offered the same one.
   */
  adjustSession(session: string, minutes: number): Promise<void>
  pauseSession(session: string): Promise<void>
  resumeSession(session: string): Promise<void>
  stopSession(session: string): Promise<void>
  /**
   * «Повторить»: writes the session that could not be written; with nothing unsaved it does nothing.
   * `suspendSession` and `checkpointSession` write it as well: the app may be gone after them.
   */
  saveSession(): Promise<void>
  /**
   * Pauses whatever session runs, for a client whose user goes away: the Mac falls asleep or is locked,
   * the app quits. The pause is at the moment of the call, however long it takes to write.
   */
  suspendSession(): Promise<void>
  /**
   * Ends the stages that are over and writes how far the session is, as the space does each second while
   * it runs: for a client whose timers stood or are about to stand, as on the phone in the background.
   */
  checkpointSession(): Promise<void>
  /**
   * The next ends of the stages, `most` at most, if the user does nothing; see `StageEnd`. The last one is of
   * the stage after which nothing goes on by itself. `watchSession` tells each change of them.
   */
  stageEnds(most: number): StageEnd[]
  /** «Сбросить цикл»: counts the full pomodoros towards the long break anew. */
  resetCycle(): Promise<void>
}

/** The only row of `time_session`. */
const sessionRow = 'session'
/** The longest a running session goes on without its checkpoint: what a crash loses. */
const checkpointEvery = 1000

/** Calls `run` in `ms` milliseconds; the result cancels it. */
export type After = (ms: number, run: () => void) => () => void
const afterTimer: After = (ms, run) => {
  const timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}

/** The session in the file of a space, if any. One that could not be written is ahead of it. */
export async function readSession(
  tx: Pick<Transaction, 'getOptional'>,
): Promise<TimeSession | null> {
  return (await readStored(tx))?.session ?? null
}
async function readStored(tx: Pick<Transaction, 'getOptional'>) {
  const row = await tx.getOptional<{ state: string; checkpoint_at: string; clock: string | null }>(
    'SELECT state, checkpoint_at, clock FROM time_session WHERE id = ?',
    [sessionRow],
  )
  return (
    row && {
      session: JSON.parse(row.state) as TimeSession,
      checkpoint: Date.parse(row.checkpoint_at),
      then: JSON.parse(row.clock ?? 'null') as ClockReading | null,
    }
  )
}

/** See `ActivePomodoro.adjustment`: one for the whole app, whatever space is open, while it runs. */
let adjustment = firstAdjustment

/** The session with another owner. */
const owned = <S extends TimeSession | null>(session: S, owner: SessionOwner): S =>
  session && { ...session, owner }

/**
 * The session of a space. Each command reads it from the file and writes what comes of it in one
 * transaction, so of two commands given at once the second one meets what the first left, and the time
 * of a session is saved exactly when the session goes. In memory there is what the last one left, to
 * tell the time and to go on from if the file takes no more: then `unsaved` goes before the file.
 */
export function openTimeTools({
  now,
  monotonic,
  newId,
  timeZone,
  overRestart,
  after = afterTimer,
  ready,
  write,
  execute,
  ownerOf,
  ownerNow,
  keep: keepOwner,
  planOf,
  setPlan,
  resultOf,
  insert,
}: {
  now: () => Date
  /** See `TaskSyncPorts.monotonic`. */
  monotonic: (() => number) | undefined
  newId: () => string
  timeZone: () => string | null
  /** See `TaskSyncPorts.overRestart`. */
  overRestart: OverRestart
  after?: After | undefined
  /** Waits for the opening of the space, which `open` below is the last step of. */
  ready: () => Promise<unknown>
  /** Runs the writing transaction of a command; refused once the space is closed. */
  write: <T>(command: (tx: Transaction) => Promise<T>) => Promise<T>
  /** Runs one statement that changes nothing of the tasks. */
  execute: (sql: string, params: unknown[]) => Promise<unknown>
  /** The occurrence a session begins with, with its title; refused if it takes no changes. */
  ownerOf: (tx: Transaction, occurrence: string) => Promise<{ owner: SessionOwner; title: string }>
  /**
   * The title the task of a session has now, null if it is gone, with the one of its parent, the project
   * it is in, and whether it is still to be done.
   */
  ownerNow: (
    tx: Pick<Transaction, 'getAll'>,
    owner: SessionOwner,
  ) => Promise<{
    title: string | null
    parentTitle: string | null
    project: string | null
    open: boolean
  }>
  /**
   * Gives the occurrence a session begins with its row, if it has none yet: a day of a series stays then as
   * it is for the session and its result (#170).
   */
  keep: (tx: Transaction, owner: SessionOwner) => Promise<void>
  /** The plan a task gives the pomodoro of an occurrence, its own or the one of its parent; null for none. */
  planOf: (tx: Transaction, occurrence: string) => Promise<PomodoroPlan | null>
  /** Gives a task, by its id, a plan of its own. */
  setPlan: (
    tx: Transaction,
    task: string,
    plan: PomodoroPlan,
    basedOn: number | undefined,
  ) => Promise<void>
  /**
   * What the result of a session is of now, which has a row from then on, with its title: Focus finally
   * refuses a result of what it does not know. Of a task that is gone nothing is left but the time.
   */
  resultOf: (
    tx: Transaction,
    owner: SessionOwner,
  ) => Promise<{ owner: FinishedSession['owner']; title: string | null }>
  /** Writes a result, for an account with its operation for Focus. */
  insert: (tx: Transaction, result: FinishedSession) => Promise<void>
}) {
  const clock = sessionClock(() => now().getTime(), monotonic)
  type Reading = ClockReading

  const none: Applied = { session: null, result: null, cycle: 0, finished: null }
  /** What the file has. */
  let stored: Applied = none
  /** What could not be written: a paused session, or the result of one that ended by itself. */
  let unsaved: Applied | null = null
  /** The command that is carried out now: on what, at which moment, and what it leaves. */
  let attempt: { on: Applied; at: number; next: Applied | null } | null = null
  /** When the commands were given that wait for their turn. */
  const asked: Reading[] = []
  /** Another owner of the session, given in a transaction that is not over yet. */
  let newOwner: SessionOwner | null = null
  /** See `Around`; as the last command or watch read it. */
  let ownerOpen = true
  let closed = false
  let cancelCheckpoint = () => {}
  let turns: Promise<unknown> = Promise.resolve()
  const listeners = new Set<() => void>()
  const tell = () => {
    for (const listener of listeners) listener()
  }

  /** The session a client sees: one that ended by itself stays until its result is written. */
  const current = () => {
    const { session, finished } = unsaved ?? stored
    return session ?? finished
  }

  async function read(tx: Transaction): Promise<Applied> {
    if (unsaved) return unsaved
    const { cycle } = await readPomodoroSettings(tx)
    return { ...none, session: await readSession(tx), cycle }
  }

  /** What is around a session with this count for the model. */
  const around = (cycle: number): Around => ({ cycle, ownerOpen })
  async function readOwner(tx: Pick<Transaction, 'getAll'>, session: TimeSession | null) {
    if (!session?.owner) return null
    const now = await ownerNow(tx, session.owner)
    ownerOpen = now.open
    return now
  }

  /** Reads the title its task has now, with the session it is of. */
  async function readTitle(tx: Pick<Transaction, 'getAll'>) {
    const session = current()
    const owner = await readOwner(tx, session)
    return {
      of: session?.id ?? null,
      title: owner?.title ?? session?.title ?? null,
      parentTitle: owner?.parentTitle ?? null,
      project: owner?.project ?? null,
    }
  }

  /** The moment of `reading` for a command on the session. */
  const momentOf = (session: TimeSession | null, reading: Reading) =>
    session?.running
      ? clock.at(reading)
      : clock.begin(reading, session ? lastMoment(session) : undefined)

  /** Writes what a command on `on` leaves at the moment `at`, which is the one of `reading`. */
  async function save(
    tx: Transaction,
    on: Applied,
    next: Applied,
    { at, reading }: { at: number; reading: Reading },
  ) {
    if (unsaved || next.cycle !== on.cycle) await storeCycle(tx, next.cycle)
    if (!unsaved && next.session === on.session) return
    if (next.result) {
      const { result } = next
      const owner = (on.session ?? on.finished)?.owner
      const now = owner && (await resultOf(tx, owner))
      await insert(tx, now ? { ...result, ...now, title: now.title ?? result.title } : result)
    }
    await tx.execute('DELETE FROM time_session')
    if (next.session)
      await tx.execute(
        'INSERT INTO time_session (id, state, checkpoint_at, clock) VALUES (?, ?, ?, ?)',
        [
          sessionRow,
          JSON.stringify(next.session),
          new Date(at).toISOString(),
          JSON.stringify(reading),
        ],
      )
  }

  /** Carries out a command given at `reading` in the transaction `tx`. */
  async function carryOut(tx: Transaction, command: SessionCommand, reading: Reading) {
    const on = await read(tx)
    const at = momentOf(on.session, reading)
    attempt = { on, at, next: null }
    // What the last session was of tells nothing of this one.
    if (command.name === 'start') ownerOpen = true
    if (on.session?.pomodoro?.plan.autoNext) await readOwner(tx, on.session)
    // An end that is not written yet goes before whatever the user does.
    const next = on.finished ? on : applyCommand(on.session, command, at, around(on.cycle))
    attempt = { on, at, next }
    await save(tx, on, next, { at, reading })
  }

  /** Whether a command changed the session apart from the stages that ended by then. */
  function adjusts({ on, at, next }: { on: Applied; at: number; next: Applied | null }) {
    const settled = applyCommand(on.session, { name: 'settle' }, at, around(on.cycle))
    return JSON.stringify(next?.session) !== JSON.stringify(settled.session)
  }

  function keep(next: Applied) {
    stored = { ...none, session: next.session, cycle: next.cycle }
    unsaved = null
    tell()
  }

  /**
   * After a write that failed: the session is on a pause from the moment of the command. The stages that
   * ended by then have ended, and the command itself is not done.
   */
  function halt({ on, at }: { on: Applied; at: number }) {
    if (unsaved || !on.session) return
    unsaved = applyCommand(on.session, { name: 'pause' }, at, around(on.cycle))
    tell()
  }

  /**
   * Runs what writes the session, one after another: each one goes by how the last one ended. `reading` is
   * when the user asked for something of the session itself.
   */
  function inTurn<T>(run: () => Promise<T>, reading?: Reading): Promise<T> {
    if (reading) asked.push(reading)
    const turn = turns.then(async () => {
      if (reading) asked.splice(asked.indexOf(reading), 1)
      await ready()
      attempt = null
      try {
        const done = await run()
        if (attempt) keep((attempt as { next: Applied }).next)
        return done
      } catch (error) {
        if (attempt && !closed) halt(attempt)
        throw error
      } finally {
        attempt = null
        plan()
      }
    })
    turns = turn.catch(() => {})
    return turn
  }

  /** Waits for the next checkpoint, or for the end of the stage if it is sooner. */
  function plan() {
    cancelCheckpoint()
    const { session } = stored
    if (closed || unsaved || !session?.running) return
    const left = (nextBoundary(session) ?? Infinity) - clock.at(clock.read())
    cancelCheckpoint = after(Math.max(0, Math.min(checkpointEvery, left)), () => {
      // A failure shows as `unsaved`.
      void checkpoint().catch(() => {})
    })
  }

  function checkpoint() {
    const reading = clock.read()
    return inTurn(async () => {
      if (unsaved) return command({ name: 'settle' }, reading)
      const { session } = stored
      if (!session?.running) return
      const at = clock.at(reading)
      const on = stored
      try {
        if ((nextBoundary(session) ?? Infinity) <= at)
          return await command({ name: 'settle' }, reading)
        await execute('UPDATE time_session SET checkpoint_at = ?, clock = ? WHERE id = ?', [
          new Date(at).toISOString(),
          JSON.stringify(reading),
          sessionRow,
        ])
      } catch (error) {
        // A locked file fails only after a while, and the user has worked on, until they asked for
        // something or their Mac fell asleep.
        const until = asked.reduce(
          (first, { steady }) => Math.min(first, steady),
          clock.read().steady,
        )
        attempt = { on, at: clock.at({ ...reading, steady: until }), next: null }
        throw error
      }
    })
  }

  /** Carries out a command on the session, if it is the one with this id. */
  async function command(
    does: Exclude<SessionCommand, { name: 'start' }>,
    reading: Reading,
    id?: string,
  ) {
    const on = unsaved ?? stored
    if (id !== undefined && current()?.id !== id) return
    // The transaction may not even begin.
    attempt = { on, at: momentOf(on.session, reading), next: on }
    await write((tx) => carryOut(tx, does, reading))
  }

  const changeSession = (session: string, action: SessionAction) => {
    const reading = clock.read()
    return inTurn(() => command({ name: action }, reading, session), reading)
  }

  /** Starts a session in the transaction of `command`, once it calls `start`; without that nothing begins. */
  async function startWithin<T>(
    { tool, occurrence, plan, remember = false, basedOn }: SessionStart,
    command: (tx: Transaction, start: () => Promise<void>) => Promise<T>,
  ): Promise<T> {
    const reading = clock.read()
    if (plan) assertPlan(plan)
    // A session whose last stage is over is not in the way, even if no timer has told it yet.
    await checkpoint().catch(() => {})
    async function start(tx: Transaction) {
      if (unsaved || (await readSession(tx))) throw new Error(sessionBusyProblem)
      const of = occurrence === null ? { owner: null, title: null } : await ownerOf(tx, occurrence)
      if (of.owner) await keepOwner(tx, of.owner)
      const begins = {
        name: 'start',
        id: newId(),
        timeZone: timeZone() ?? 'UTC',
        ...of,
      } as const
      if (tool === 'stopwatch') return carryOut(tx, { ...begins, tool }, reading)
      const own = plan ?? (occurrence === null ? null : await planOf(tx, occurrence))
      if (plan && remember && of.owner) await setPlan(tx, of.owner.task, plan, basedOn)
      const { plan: general } = await readPomodoroSettings(tx)
      await carryOut(tx, { ...begins, tool, plan: own ?? general }, reading)
    }
    return inTurn(() => write((tx) => command(tx, () => start(tx))))
  }

  /**
   * Carries out an action on the session `id` in the transaction of `command`, which gets the session of the space
   * as it is at this moment, once it calls `change`; without that nothing changes. What cannot be written stops the
   * session in memory, as after `changeSession`.
   */
  async function changeWithin<T>(
    id: string,
    action: SessionAction,
    command: (
      tx: Transaction,
      session: ActiveSession | null,
      change: () => Promise<void>,
    ) => Promise<T>,
  ): Promise<T> {
    const reading = clock.read()
    await checkpoint().catch(() => {})
    return inTurn(async () => {
      const on = unsaved ?? stored
      const at = momentOf(on.session, reading)
      // The transaction may not even begin.
      if (on.session?.id === id) attempt = { on, at, next: null }
      return write(async (tx) => {
        attempt = null
        const { of: _of, ...titles } = await readTitle(tx)
        const session = on.session && shownSession(on.session, { ...titles, at, unsaved: false })
        return command(tx, session, () => carryOut(tx, { name: action }, reading))
      })
    }, reading)
  }

  const commands: SessionCommands = {
    startSession: (start) => startWithin(start, (_tx, begin) => begin()),
    changeSession,
    adjustSession(session, minutes) {
      const reading = clock.read()
      return inTurn(async () => {
        if (!isAdjustment(minutes))
          throw new Error('Остаток меняется на целое число минут от 1 до 20.')
        await command({ name: 'adjust', minutes }, reading, session)
        if (attempt && adjusts(attempt)) adjustment = minutes
      }, reading)
    },
    pauseSession: (session) => changeSession(session, 'pause'),
    resumeSession: (session) => changeSession(session, 'resume'),
    stopSession: (session) => changeSession(session, 'stop'),
    async saveSession() {
      const reading = clock.read()
      await inTurn(async () => {
        if (unsaved) await command({ name: 'settle' }, reading)
      })
    },
    suspendSession() {
      const reading = clock.read()
      return inTurn(async () => {
        if (stored.session?.running || unsaved) await command({ name: 'pause' }, reading)
      }, reading)
    },
    checkpointSession: checkpoint,
    stageEnds(most) {
      const { session, cycle } = stored
      if (!session?.running || unsaved) return []
      const reading = clock.read()
      // The session goes by its own clock, and the notifications by the one of the device.
      const ahead = Math.round(reading.wall) - clock.at(reading)
      return stageEnds(session, around(cycle), most).map((end) => ({ ...end, at: end.at + ahead }))
    },
    async resetCycle() {
      // An interval that is over counts towards the cycle that is reset.
      await checkpoint().catch(() => {})
      const reading = clock.read()
      return inTurn(async () => {
        const next = await write(async (tx) => {
          const on = await read(tx)
          const reset = { ...on, cycle: 0 }
          await save(tx, on, reset, { at: momentOf(on.session, reading), reading })
          return reset
        })
        keep(next)
      })
    },
  }

  return {
    commands,
    startWithin,
    changeWithin,
    read: clock.read,
    /** The task of the session, by its id. */
    task: () => current()?.owner?.task ?? null,
    /** Runs a transaction that may end the session with `completeOwner` or `stop`. */
    inTurn,
    /** Ends the session with the deletion of its task that the transaction `tx` makes. */
    stop: (tx: Transaction, reading: Reading) => carryOut(tx, { name: 'stop' }, reading),
    /** The occurrence of the session, and whether it is of a series; null without a task. */
    at() {
      const owner = current()?.owner
      return owner ? { occurrence: owner.occurrence, ofSeries: owner.source !== null } : null
    },
    /** Ends the session with the mark of its task that the transaction `tx` makes. */
    completeOwner: (tx: Transaction, reading: Reading) =>
      carryOut(tx, { name: 'completeOwner' }, reading),
    /** Goes on with the session for another occurrence, which took the place of the one it is of. */
    async setOwner(tx: Transaction, owner: SessionOwner) {
      const session = await readSession(tx)
      if (!session) return
      await tx.execute('UPDATE time_session SET state = ? WHERE id = ?', [
        JSON.stringify({ ...session, owner }),
        sessionRow,
      ])
      newOwner = owner
    },
    /** Tells how the transaction of a command ended, which may have given the session another owner. */
    written(done: boolean) {
      const owner = newOwner
      newOwner = null
      if (!owner || !done) return
      const give = (of: Applied): Applied => ({
        ...of,
        session: owned(of.session, owner),
        finished: owned(of.finished, owner),
      })
      stored = give(stored)
      unsaved = unsaved && give(unsaved)
      tell()
    },
    /**
     * The last step of the opening of the space: what the time without the app makes of the session, see
     * `afterRestart`. If that cannot be written, the space opens with it unsaved.
     */
    async open() {
      let restored = none
      try {
        await write(async (tx) => {
          const { cycle } = await readPomodoroSettings(tx)
          const kept = await readStored(tx)
          restored = { ...none, session: kept?.session ?? null, cycle }
          if (!kept?.session.running) return
          const { session, checkpoint, then } = kept
          const reading = clock.read()
          const at =
            overRestart === 'pause'
              ? checkpoint
              : then
                ? clock.goOn(reading, checkpoint, then)
                : clock.begin(reading, checkpoint)
          await readOwner(tx, session)
          const next = afterRestart(session, { checkpoint, now: at, ...around(cycle) }, overRestart)
          attempt = { on: restored, at, next }
          await save(tx, restored, next, { at, reading })
          restored = next
        })
        keep(restored)
      } catch (error) {
        if (!attempt || closed) throw error
        halt(attempt)
      } finally {
        attempt = null
      }
      plan()
    },
    /** Calls `listener` after each change of the session, not as its time goes on. */
    onChange(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    readTitle,
    /** The session as it is at this moment, with the title that was read; undefined for another one. */
    shown({
      of,
      ...titles
    }: {
      of: string | null
      title: string | null
      parentTitle: string | null
      project: string | null
    }): ActiveSession | null | undefined {
      const session = current()
      if ((session?.id ?? null) !== of) return undefined
      const at = session?.running ? clock.at(clock.read()) : 0
      return (
        session && shownSession(session, { ...titles, at, unsaved: unsaved !== null, adjustment })
      )
    },
    /**
     * What a change of tells something new: all of the session but its time, and what `stageEnds` goes by.
     */
    state: () => JSON.stringify([current(), unsaved !== null, stored.cycle, ownerOpen, adjustment]),
    /** Ends the checkpoints with the space. */
    end() {
      closed = true
      cancelCheckpoint()
      listeners.clear()
    },
  }
}
