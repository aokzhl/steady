import { productionOrigins } from '@steady/native-session'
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
export const sessionClient = createSessionApi(
  {
    sso: process.env.EXPO_PUBLIC_STEADY_SSO_ORIGIN ?? known.sso,
    focus: process.env.EXPO_PUBLIC_STEADY_FOCUS_ORIGIN ?? known.focus,
  },
  (request) =>
    nativeFetch(request, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    }),
)
