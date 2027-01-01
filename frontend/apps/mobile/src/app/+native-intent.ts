import { takeSignInAddress } from '@/modules/account'

/**
 * Every address the system opens Steady with comes here before the router: null leaves the screen as it is. The
 * return of a sign-in is no screen, and the router would show its code as one that is not found.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  if (!takeSignInAddress(path)) return path
  return initial ? '/' : null
}
