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
   * the space has a session, also a paused one, and for a task that takes no changes.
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
  resultOf,
  insert,
}: {
  now: () => Date
  /** See `TaskSyncPorts.monotonic`. */
  monotonic: (() => number) | undefined
  newId: () => string
  timeZone: () => string | null
  /** Runs the writing transaction of a command of the open space. */
  write: <T>(command: (tx: Transaction) => Promise<T>) => Promise<T>
  /** The occurrence a session begins with, with its title; refused if it takes no changes. */
  ownerOf: (tx: Transaction, occurrence: string) => Promise<{ owner: SessionOwner; title: string }>
  /** The title the task of a session has now; null if it is gone. */
  titleOf: (tx: Pick<Transaction, 'getAll'>, owner: SessionOwner) => Promise<string | null>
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
      const now = session?.owner && (await resultOf(tx, session.owner))
      const { result } = next
      await insert(tx, now ? { ...result, ...now, title: now.title ?? result.title } : result)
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
        const of =
          occurrence === null ? { owner: null, title: null } : await ownerOf(tx, occurrence)
        const start = { name: 'start', id: newId(), tool, ...of } as const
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
    /** Ends the session with the mark of its task that the transaction `tx` makes. */
    async completeOwner(tx: Transaction, reading: Reading) {
      await carryOut(tx, await readSession(tx), { name: 'completeOwner' }, reading)
    },
    /** Goes on with the session for another occurrence, which took the place of the one it is of. */
    async setOwner(tx: Transaction, owner: SessionOwner) {
      const session = await readSession(tx)
      if (!session) return
      await tx.execute('UPDATE time_session SET state = ? WHERE id = ?', [
        JSON.stringify({ ...session, owner }),
        sessionRow,
      ])
    },
    /** What the watch of the session reads. */
    async readShown(tx: Pick<Transaction, 'getAll' | 'getOptional'>) {
      const session = await readSession(tx)
      if (!session) return null
      const title = session.owner && (await titleOf(tx, session.owner))
      return { session, title: title ?? session.title }
    },
    /** The session as it is at this moment. */
    shown({ session, title }: { session: TimeSession; title: string | null }): ActiveSession {
      const { id, tool, owner, running } = session
      return {
        id,
        tool,
        owner: owner && { task: owner.task, occurrence: owner.occurrence },
        title,
        running: running !== null,
        activeMs: activeMs(session, clock.at(clock.read())),
      }
    },
  }
}
