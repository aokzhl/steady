import type { Account, Credentials } from '@steady/native-session'

export type { Account, Credentials } from '@steady/native-session'

export const readinessChannel = 'service:readiness'

export const currentAccountChannel = 'account:current'
export const accountContextChannel = 'account:context'
export const readDemoTaskChannel = 'demoTask:read'
export const updateDemoTaskChannel = 'demoTask:update'
export const signInChannel = 'account:signIn'
export const signOutChannel = 'account:signOut'
export const flushRevocationsChannel = 'account:flushRevocations'

export type ServiceId = 'sso' | 'focus'
export type ServiceStatus = 'ready' | 'unavailable'

export type AccountContext =
  | { kind: 'guest'; scope: string }
  | { kind: 'signedIn'; account: Account; scope: string }
  | { kind: 'unavailable'; account: Account | null; scope: string | null }

export type DemoTask = { time: string; completed: boolean }

export interface DesktopApi {
  getAccountContext(): Promise<AccountContext>
  readDemoTask(scope: string): Promise<DemoTask>
  updateDemoTask(scope: string, patch: Partial<DemoTask>): Promise<DemoTask>
  getAccount(): Promise<Account | null>
  signIn(credentials: Credentials): Promise<Account | null>
  signOut(): Promise<void>
  flushRevocations(): Promise<void>
  readServiceReadiness(service: ServiceId): Promise<ServiceStatus>
}
