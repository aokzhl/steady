import { activeSessionProblem } from '@steady/task-sync/project'

/**
 * What to tell about a command on a project that failed with `error`: a refusal because of an active
 * session says itself what to do first, anything else is `failure`. Electron puts its own words
 * before the message of main.
 */
export function commandFailure(error: Error, failure: string): string {
  return error.message.includes(activeSessionProblem) ? activeSessionProblem : failure
}
