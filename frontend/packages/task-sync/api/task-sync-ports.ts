import type { CommonPowerSyncDatabase } from '@powersync/common'

/** A short-lived PowerSync token from sso for the signed-in device session. */
export type SyncToken = { token: string; expires_in: number }

/** One operation of an upload transaction, as Focus `POST /task-changes` accepts it. */
export type TaskChangeOperation =
  | { id: string; table: 'tasks'; op: 'put'; row_id: string; data: { title: string } }
  | {
      id: string
      table: 'task_occurrences'
      op: 'put'
      row_id: string
      data: { task_id: string; scheduled_on: string; completed: boolean }
    }

export type TaskChangeOutcome = { id: string; status: 'applied' | 'rejected' }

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
   * Sends one upload transaction to Focus. Null reports a rejected access token;
   * a thrown error means the transaction stays queued for a later attempt.
   */
  applyTaskChanges: (
    accessToken: string,
    operations: TaskChangeOperation[],
  ) => Promise<TaskChangeOutcome[] | null>
  /** A new random UUID for rows and operations. */
  newId: () => string
}
