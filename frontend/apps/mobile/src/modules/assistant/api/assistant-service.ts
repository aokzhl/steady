import { productionOrigins } from '@steady/native-session'
import { fetch as nativeFetch } from 'expo/fetch'
import { Platform } from 'react-native'

const host = Platform.OS === 'android' ? '10.0.2.2' : 'localhost'
const known = __DEV__ ? `https://${host}:8004` : productionOrigins.assistant
/** Null when this build does not know where the Assistant is; an empty one leaves the app without it. */
export const assistantOrigin = (process.env.EXPO_PUBLIC_STEADY_ASSISTANT_ORIGIN ?? known) || null

/**
 * Gives the body in parts as they come. How long to wait the request tells itself: a reply goes on for longer than
 * any other answer.
 */
export const fetchService = (request: Request) =>
  nativeFetch(request, { credentials: 'omit', redirect: 'error' })
