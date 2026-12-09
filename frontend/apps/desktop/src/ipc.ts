import type { Account, Credentials } from '@steady/native-session'

export type { Account, Credentials } from '@steady/native-session'

export const readinessChannel = 'service:readiness'

export const currentAccountChannel = 'account:current'
export const signInChannel = 'account:signIn'
export const signOutChannel = 'account:signOut'
export const flushRevocationsChannel = 'account:flushRevocations'

export type ServiceId = 'sso' | 'focus'
export type ServiceStatus = 'ready' | 'unavailable'

export interface DesktopApi {
  getAccount(): Promise<Account | null>
  signIn(credentials: Credentials): Promise<Account | null>
  signOut(): Promise<void>
  flushRevocations(): Promise<void>
  readServiceReadiness(service: ServiceId): Promise<ServiceStatus>
}
