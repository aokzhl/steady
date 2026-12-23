import { requireNativeModule } from 'expo'

const clock = requireNativeModule<{ now: () => number }>('SteadyClock')

/**
 * Milliseconds by a clock the user cannot move and which goes on while the phone sleeps; the one behind
 * `performance.now()` stands then on Android. It begins anew when the phone restarts, so a reading means
 * nothing to the next start of the app. The native part is in `modules/steady-clock`.
 */
export const steadyNow = (): number => clock.now()
