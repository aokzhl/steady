import { fetch as nativeFetch } from 'expo/fetch'
import { Platform } from 'react-native'
import { createSessionApi } from './session-api'

const host = Platform.OS === 'android' ? '10.0.2.2' : 'localhost'
/** HTTPS address of PowerSync Service for the session's sync token. */
export const syncOrigin = process.env.EXPO_PUBLIC_STEADY_SYNC_ORIGIN ?? `https://${host}:8003`
export const sessionClient = createSessionApi(
  {
    sso: process.env.EXPO_PUBLIC_STEADY_SSO_ORIGIN ?? `https://${host}:8001`,
    focus: process.env.EXPO_PUBLIC_STEADY_FOCUS_ORIGIN ?? `https://${host}:8002`,
  },
  (request) =>
    nativeFetch(request, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    }),
)
