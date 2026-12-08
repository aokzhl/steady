export const readinessChannel = 'service:readiness'

export type ServiceId = 'sso' | 'focus'
export type ServiceStatus = 'ready' | 'unavailable'

export interface DesktopApi {
  readServiceReadiness(service: ServiceId): Promise<ServiceStatus>
}
