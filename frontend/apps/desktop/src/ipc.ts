import type { Account, Credentials } from '@steady/native-session'
import type { TaskOccurrence } from '@steady/task-sync'

export type { Account, Credentials } from '@steady/native-session'
export type { TaskOccurrence } from '@steady/task-sync'

export const readinessChannel = 'service:readiness'

export const currentAccountChannel = 'account:current'
export const accountContextChannel = 'account:context'
export const readDemoTaskChannel = 'demoTask:read'
export const updateDemoTaskChannel = 'demoTask:update'
export const signInChannel = 'account:signIn'
export const signOutChannel = 'account:signOut'
export const flushRevocationsChannel = 'account:flushRevocations'
export const watchDayTasksChannel = 'dayTasks:watch'
export const unwatchDayTasksChannel = 'dayTasks:unwatch'
export const dayTasksChangedChannel = 'dayTasks:changed'
export const createTaskChannel = 'dayTasks:create'
export const setTaskCompletedChannel = 'dayTasks:setCompleted'
export const unsentTaskChangesChannel = 'account:unsentTaskChanges'

export type ServiceId = 'sso' | 'focus'
export type ServiceStatus = 'ready' | 'unavailable'

export type AccountContext =
  | { kind: 'guest'; scope: string }
  | { kind: 'signedIn'; account: Account; scope: string }
  /** sso closed the device session: the account keeps its local tasks until a new sign-in. */
  | { kind: 'signInRequired'; account: Account; scope: string }
  | { kind: 'unavailable'; account: Account | null; scope: string | null }

export type DemoTask = { time: string; completed: boolean }

export interface DesktopApi {
  getAccountContext(): Promise<AccountContext>
  readDemoTask(scope: string): Promise<DemoTask>
  updateDemoTask(scope: string, patch: Partial<DemoTask>): Promise<DemoTask>
  /** `null` reports that the account tasks cannot be read; returns the unsubscribe function. */
  watchDayTasks(
    scope: string,
    day: string,
    listener: (tasks: TaskOccurrence[] | null) => void,
  ): () => void
  /** Creates a one-off account task on `day`; it is listed at once and delivered later. */
  createTask(scope: string, input: { title: string; day: string }): Promise<TaskOccurrence>
  /** Marks or unmarks an account task occurrence; the live list shows it at once. */
  setTaskCompleted(scope: string, occurrence: string, completed: boolean): Promise<void>
  /**
   * Task changes of the signed-in or lapsed account that Focus has not accepted yet. Sign-out
   * leaves them on this device until the next sign-in to that account; 0 for a guest.
   */
  readUnsentTaskChanges(): Promise<number>
  getAccount(): Promise<Account | null>
  signIn(credentials: Credentials): Promise<Account | null>
  signOut(): Promise<void>
  flushRevocations(): Promise<void>
  readServiceReadiness(service: ServiceId): Promise<ServiceStatus>
}
