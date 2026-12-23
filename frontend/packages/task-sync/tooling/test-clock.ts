// The days of the tests are of December 2026. Without a clock of its own a space would take the real day, and a
// test would fail once that has passed.

const began = new Date(2026, 11, 23, 12).getTime()
const started = Date.now()
let last = 0

/**
 * The time since the tests began, on the 23rd of December 2026. It never gives one moment twice: the order of
 * tasks, projects and labels is by it, and a fast test makes two in one millisecond.
 */
export const testNow = () => new Date((last = Math.max(began + Date.now() - started, last + 1)))
