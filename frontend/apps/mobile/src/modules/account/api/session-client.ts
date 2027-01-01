import { productionOrigins } from '@steady/native-session'
import { createProviderApi } from '@steady/native-session/provider'
import { fetch as nativeFetch } from 'expo/fetch'
import { Platform } from 'react-native'
import { createSessionApi } from './session-api'

const host = Platform.OS === 'android' ? '10.0.2.2' : 'localhost'
// A release build goes to production, a development one to the services on the computer. The checks name
// the addresses of their stand in the bundle.
const known = __DEV__
  ? { sso: `https://${host}:8001`, focus: `https://${host}:8002`, sync: `https://${host}:8003` }
  : productionOrigins
/** HTTPS address of PowerSync Service for the session's sync token. */
export const syncOrigin = process.env.EXPO_PUBLIC_STEADY_SYNC_ORIGIN ?? known.sync
const ssoOrigin = process.env.EXPO_PUBLIC_STEADY_SSO_ORIGIN ?? known.sso

/** How long an answer is waited for, in ms: sso gives the mail service 8 seconds before it answers. */
const patience = 15_000

const send = (request: Request, signal: AbortSignal) =>
  nativeFetch(request, { credentials: 'omit', redirect: 'error', signal })

export const sessionClient = createSessionApi(
  { sso: ssoOrigin, focus: process.env.EXPO_PUBLIC_STEADY_FOCUS_ORIGIN ?? known.focus },
  (request) => send(request, AbortSignal.timeout(10_000)),
)

/** What sso answers about Google and the ways to sign in. */
export const providerClient = createProviderApi({
  origin: ssoOrigin,
  async fetch(request) {
    const signal = AbortSignal.timeout(patience)
    try {
      return await send(request, signal)
    } catch (error) {
      // The errors of Expo do not tell a slow answer from a missing network.
      if (signal.aborted)
        throw Object.assign(new Error('sso is slow to answer'), { name: 'TimeoutError' })
      throw error
    }
  },
})
