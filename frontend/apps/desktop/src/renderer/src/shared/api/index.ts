import type { DesktopApi } from '../../../../ipc'

declare global {
  interface Window {
    steady: DesktopApi
  }
}

export const readServiceReadiness: DesktopApi['readServiceReadiness'] = (service) =>
  window.steady.readServiceReadiness(service)

export type { ServiceId, ServiceStatus } from '../../../../ipc'
