import type { FocusStore } from '@steady/stores'
import type { ActiveSession, SessionAction } from '@/shared/api'

export { notStarted } from '@steady/stores'

/** A session with the moment the window got it, by `performance.now()`, which the user cannot move. */
export type ShownSession = { session: ActiveSession; at: number }

/**
 * The session of a time tool with its commands, as plain data for the screens that are not on the stores
 * yet. It changes with the session and not as its time goes on: `SessionTime` tells the time.
 */
export type FocusSession = {
  /**
   * The session with the moment it was told; null without one, or until it is known. After a write that
   * failed it is `unsaved`, on a pause with all its time, until any command writes it.
   */
  shown: ShownSession | null
  start: FocusStore['start']
  /** Changes the session if it is still the one of the space; true once it is saved. */
  change: (session: ActiveSession, action: SessionAction) => Promise<boolean>
  /** Changes what is left of the work interval by whole minutes. */
  adjust: (session: ActiveSession, minutes: number) => Promise<boolean>
  /** «Повторить» after a write that failed. */
  save: () => Promise<boolean>
}
