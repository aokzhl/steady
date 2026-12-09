import type { DesktopApi } from '../../../../ipc'

declare global {
  interface Window {
    steady: DesktopApi
  }
}

export const readServiceReadiness: DesktopApi['readServiceReadiness'] = (service) =>
  window.steady.readServiceReadiness(service)

export type { ServiceId, ServiceStatus } from '../../../../ipc'

export const getAccount: DesktopApi['getAccount'] = () => window.steady.getAccount()
export const signIn: DesktopApi['signIn'] = (credentials) => window.steady.signIn(credentials)
export const signOut: DesktopApi['signOut'] = () => window.steady.signOut()
export const flushRevocations: DesktopApi['flushRevocations'] = () =>
  window.steady.flushRevocations()
export type { Account, Credentials } from '../../../../ipc'
