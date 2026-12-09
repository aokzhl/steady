export const readinessChannel = 'service:readiness'

export const currentAccountChannel = 'account:current'
export const signInChannel = 'account:signIn'

export interface Account {
  id: string
  email: string
}

export interface Credentials {
  email: string
  password: string
}

export type ServiceId = 'sso' | 'focus'
export type ServiceStatus = 'ready' | 'unavailable'

export interface DesktopApi {
  getAccount(): Promise<Account | null>
  signIn(credentials: Credentials): Promise<Account | null>
  readServiceReadiness(service: ServiceId): Promise<ServiceStatus>
}
