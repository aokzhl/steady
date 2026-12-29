import type { CommonPowerSyncDatabase } from '@powersync/common'
import type { components } from '@steady/native-session/focus'

import type { RefusalReason } from '../model/task-schema.ts'
import type { ThemePort } from '../model/proposed-tools.ts'
import type { OverRestart } from '../model/time-session.ts'
import type { After } from '../service/time-tools.ts'

type FocusSchemas = components['schemas']

/** A short-lived PowerSync token from sso for the signed-in device session. */
export type SyncToken = { token: string; expires_in: number }

/**
 * One operation of an upload transaction, as Focus `POST /task-changes` accepts it: the union
 * of every table and operation of the Focus registry, generated from its OpenAPI.
 */
export type TaskChangeOperation = FocusSchemas['TaskChanges']['operations'][number]

/** Revisions are versions of the entity in which each group of fields last changed. */
export type TaskChangeOutcome =
  | { id: string; status: 'applied'; revisions: Record<string, number> }
  /** Without a reason from a Focus before the registry: `refused`. */
  | { id: string; status: 'rejected'; reason?: RefusalReason | undefined }
  | {
      id: string
      status: 'conflict'
      /** Values Focus holds for the changed groups; nothing of the operation was applied. */
      confirmed: Record<string, string | number | boolean | null>
      revisions: Record<string, number>
    }

export type TaskSyncPorts = {
  /** The account's own PowerSync database file, opened with `taskSchema`. */
  database: CommonPowerSyncDatabase
  /** The account that owns the file; tokens of any other account are refused. */
  owner: string
  /** HTTPS address of PowerSync Service. */
  endpoint: string
  /** A sync token for the current session, or null while the device cannot get one. */
  issueSyncToken: () => Promise<SyncToken | null>
  /** Runs a request with the session's access token, renewing once after it answers null. */
  authorized: <T>(request: (accessToken: string) => Promise<T | null>) => Promise<T | null>
  /**
   * Sends one upload transaction to Focus. Null reports a rejected access token (401) and
   * `invalid` a transaction Focus refused as invalid data (422), which is final. A thrown error
   * (network, timeout, 5xx) means the transaction stays queued for a later attempt.
   */
  applyTaskChanges: (
    accessToken: string,
    operations: TaskChangeOperation[],
  ) => Promise<TaskChangeOutcome[] | 'invalid' | null>
  /** A new random UUID for rows and operations. */
  newId: () => string
  /** The current moment, for the moments of creation and completion; the clock by default. */
  now?: () => Date
  /**
   * Milliseconds of a clock that goes on evenly whatever the user does with the one of the device, also
   * while the device sleeps: a running session is measured by it. Without it, by `now`. With `overRestart:
   * 'goOn'` it has to count from the start of the device, not of the app: it tells the absence too.
   */
  monotonic?: () => number
  /**
   * What becomes of a running session while the app does not run: a pause from the last checkpoint on by
   * default, as on the Mac, or it goes on, as on the phone; see `afterRestart`.
   */
  overRestart?: OverRestart
  /** Runs the checkpoints of a running session; a timer by default, tests replace it. */
  after?: After
  /** The name of the time zone of the device; by default the one of the platform. */
  timeZone?: () => string | null
  /** The theme of the device, for the Proposals of the Assistant; without it they cannot change it. */
  theme?: ThemePort
  /**
   * Waits `ms` before the next upload attempt and returns early once `signal` aborts.
   * Defaults to a timer; tests replace it to observe the intervals.
   */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  /**
   * PowerSync's own pauses: 5 s after a failed request and 1 s between uploads by default. Tests
   * shorten them.
   */
  syncDelays?: { retryDelayMs: number; crudUploadThrottleMs: number }
}
