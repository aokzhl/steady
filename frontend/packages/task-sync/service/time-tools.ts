import type { Transaction } from '@powersync/common'

import {
  activeMs,
  applyCommand,
  lastMoment,
  sessionBusyProblem,
  sessionClock,
  type ActiveSession,
  type SessionCommand,
  type SessionOwner,
  type TimeSession,
} from '../model/time-session.ts'
import type { FinishedSession } from '../model/time-results.ts'

/** The commands of the session of a space: one at a time, also while it is paused (Q15 (#136)). */
export type SessionCommands = {
  /**
   * Starts a tool for an occurrence, or without a task with null. Refused with `sessionBusyProblem` while
   * the space has a session, also a paused one, and for a task that takes no changes. A day of a series
   * gets its row, so the result has one to be of.
   */
  startSession(start: { tool: 'stopwatch'; occurrence: string | null }): Promise<void>
  /**
   * Pause, go on with and end the session with this id. For another one or none they do nothing, so a
   * second press never reaches the session that was started meanwhile.
   */
  pauseSession(session: string): Promise<void>
  resumeSession(session: string): Promise<void>
  /** Saves the time of work as a result and ends the session in one transaction; the task stays open. */
  stopSession(session: string): Promise<void>
}

/** The only row of `time_session`. */
const sessionRow = 'session'

/** The session of a space, if any. */
export async function readSession(
  tx: Pick<Transaction, 'getOptional'>,
): Promise<TimeSession | null> {
  const row = await tx.getOptional<{ state: string }>(
    'SELECT state FROM time_session WHERE id = ?',
    [sessionRow],
  )
  return row && (JSON.parse(row.state) as TimeSession)
}

/**
 * The session of a space. Its file holds the only state: each command reads it and writes what comes
 * of it in one transaction, so of two commands given at once the second one meets what the first left,
 * and the time of a session is saved exactly when the session goes.
 */
export function openTimeTools({
  now,
  monotonic,
  newId,
  timeZone,
  write,
  ownerOf,
  titleOf,
  insert,
}: {
  now: () => Date
  /** See `TaskSyncPorts.monotonic`. */
  monotonic: (() => number) | undefined
  newId: () => string
  timeZone: () => string | null
  /** Runs the writing transaction of a command of the open space. */
  write: <T>(command: (tx: Transaction) => Promise<T>) => Promise<T>
  /** The occurrence a session begins with, which has a row from then on; refused if it takes none. */
  ownerOf: (tx: Transaction, occurrence: string) => Promise<SessionOwner>
  /** The title the task of an occurrence has now; null if it is gone. */
  titleOf: (tx: Pick<Transaction, 'getAll'>, occurrence: string) => Promise<string | null>
  /** Writes a result, for an account with its operation for Focus. */
  insert: (tx: Transaction, result: FinishedSession) => Promise<void>
}) {
  const clock = sessionClock(() => now().getTime(), monotonic)
  type Reading = ReturnType<typeof clock.read>

  const store = async (tx: Transaction, session: TimeSession, at: number) => {
    await tx.execute('DELETE FROM time_session')
    await tx.execute('INSERT INTO time_session (id, state, checkpoint_at) VALUES (?, ?, ?)', [
      sessionRow,
      JSON.stringify(session),
      new Date(at).toISOString(),
    ])
  }

  /** Carries out a command given at `reading` on the session read in the same transaction. */
  async function carryOut(
    tx: Transaction,
    session: TimeSession | null,
    command: SessionCommand,
    reading: Reading,
  ) {
    const at = session?.running
      ? clock.at(reading)
      : clock.begin(reading, session ? lastMoment(session) : undefined)
    const next = applyCommand(session, command, at)
    if (next.session === session) return
    if (next.session) return store(tx, next.session, at)
    if (next.result) {
      const owner = session?.owner ?? null
      const title = owner && (await titleOf(tx, owner.occurrence))
      await insert(tx, {
        ...next.result,
        owner: owner && { ...owner, title: title ?? owner.title },
      })
    }
    await tx.execute('DELETE FROM time_session')
  }

  /** Carries out a command for the session `id`, unless it has ended. */
  async function command(id: string, name: 'pause' | 'resume' | 'stop') {
    const reading = clock.read()
    await write(async (tx) => {
      const session = await readSession(tx)
      if (session?.id === id) await carryOut(tx, session, { name }, reading)
    })
  }

  const commands: SessionCommands = {
    async startSession({ tool, occurrence }) {
      const reading = clock.read()
      await write(async (tx) => {
        const session = await readSession(tx)
        if (session) throw new Error(sessionBusyProblem)
        const owner = occurrence === null ? null : await ownerOf(tx, occurrence)
        const start = { name: 'start', id: newId(), tool, owner } as const
        await carryOut(tx, null, { ...start, timeZone: timeZone() ?? 'UTC' }, reading)
      })
    },
    pauseSession: (session) => command(session, 'pause'),
    resumeSession: (session) => command(session, 'resume'),
    stopSession: (session) => command(session, 'stop'),
  }

  return {
    commands,
    read: clock.read,
    /** Ends the session of an occurrence that is marked as done in the transaction `tx`, if it has one. */
    async completeOwner(tx: Transaction, occurrence: string, reading: Reading) {
      const session = await readSession(tx)
      if (session?.owner?.occurrence === occurrence)
        await carryOut(tx, session, { name: 'completeOwner' }, reading)
    },
    /** What the watch of the session reads. */
    async readShown(tx: Pick<Transaction, 'getAll' | 'getOptional'>) {
      const session = await readSession(tx)
      const title = session?.owner ? await titleOf(tx, session.owner.occurrence) : null
      return session && { session, title }
    },
    /** The session as it is at this moment. */
    shown({ session, title }: { session: TimeSession; title: string | null }): ActiveSession {
      const { id, tool, owner, running } = session
      return {
        id,
        tool,
        owner: owner && { ...owner, title: title ?? owner.title },
        running: running !== null,
        activeMs: activeMs(session, clock.at(clock.read())),
      }
    },
  }
}
