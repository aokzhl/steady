import type { CommonPowerSyncDatabase } from '@powersync/common'

/** A short-lived PowerSync token from sso for the signed-in device session. */
export type SyncToken = { token: string; expires_in: number }

export type TaskSyncPorts = {
  /** The account's own PowerSync database file, opened with `taskSchema`. */
  database: CommonPowerSyncDatabase
  /** The account that owns the file; tokens for any other account are refused. */
  owner: string
  /** HTTPS address of PowerSync Service. */
  endpoint: string
  /** A token for the current session, or null while the device cannot get one. */
  issueSyncToken: () => Promise<SyncToken | null>
}
