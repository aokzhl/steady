import type { Account, Credentials } from '@steady/native-session'
import type { TaskOccurrence } from '@steady/task-sync'

export type { Account, Credentials } from '@steady/native-session'
export type { TaskOccurrence } from '@steady/task-sync'

export const accountContextChannel = 'account:context'
export const signInChannel = 'account:signIn'
export const signOutChannel = 'account:signOut'
export const flushRevocationsChannel = 'account:flushRevocations'
// Task channels take the scope of the account context; main opens the space of its guest or
// account and refuses a scope that is no longer current.
export const watchDayTasksChannel = 'tasks:watchDay'
export const unwatchTasksChannel = 'tasks:unwatch'
export const tasksChangedChannel = 'tasks:changed'
export const createTaskChannel = 'tasks:create'
export const setTaskCompletedChannel = 'tasks:setCompleted'
export const setTaskPlannedTimeChannel = 'tasks:setPlannedTime'
export const unsentTaskChangesChannel = 'account:unsentTaskChanges'

export type AccountContext =
  | { kind: 'guest'; scope: string }
  | { kind: 'signedIn'; account: Account; scope: string }
  /** sso closed the device session: the account keeps its local tasks until a new sign-in. */
  | { kind: 'signInRequired'; account: Account; scope: string }
  | { kind: 'unavailable'; account: Account | null; scope: string | null }

export interface DesktopApi {
  getAccountContext(): Promise<AccountContext>
  /**
   * Watches the tasks of `day` in the guest's or the account's space of `scope`. `null` reports
   * that they cannot be read; returns the unsubscribe function.
   */
  watchDayTasks(
    scope: string,
    day: string,
    listener: (tasks: TaskOccurrence[] | null) => void,
  ): () => void
  /**
   * Creates a one-off task on `day`, or without a date with null. It is listed at once; an
   * account task is delivered later.
   */
  createTask(scope: string, input: { title: string; day: string | null }): Promise<TaskOccurrence>
  /** Marks or unmarks a task occurrence; the live list shows it at once. */
  setTaskCompleted(scope: string, occurrence: string, completed: boolean): Promise<void>
  /**
   * Sets the planned time of a task occurrence in minutes since midnight, or clears it
   * with null; the live list shows it at once.
   */
  setTaskPlannedTime(scope: string, occurrence: string, minutes: number | null): Promise<void>
  /**
   * Task changes of the signed-in or lapsed account that Focus has not accepted yet. Sign-out
   * leaves them on this device until the next sign-in to that account; 0 for a guest.
   */
  readUnsentTaskChanges(): Promise<number>
  signIn(credentials: Credentials): Promise<Account | null>
  signOut(): Promise<void>
  flushRevocations(): Promise<void>
}
