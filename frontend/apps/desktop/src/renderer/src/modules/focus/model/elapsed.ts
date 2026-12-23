import type { ActiveSession } from '@/shared/api'

/** A session with the moment the window got it, by `performance.now()`, which the user cannot move. */
export type ShownSession = { session: ActiveSession; at: number }

export const shownAt = (session: ActiveSession, at: number): ShownSession => ({ session, at })

/** The time of work of a session at the moment `now` of the same clock, in ms. */
export const elapsedMs = ({ session, at }: ShownSession, now: number): number =>
  session.activeMs + (session.running ? Math.max(0, now - at) : 0)

/** How long the seconds shown for `ms` stay the same. */
export const untilNextSecond = (ms: number): number => 1000 - (Math.floor(ms) % 1000)
