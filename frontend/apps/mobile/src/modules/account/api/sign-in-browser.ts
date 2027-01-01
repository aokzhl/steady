import {
  dismissAuthSession,
  openAuthSessionAsync,
  WebBrowserResultType,
  type WebBrowserAuthSessionResult,
} from 'expo-web-browser'
import { Platform } from 'react-native'

/** Where the browser comes back to: the id of the app as a scheme, see `app.json`. */
export const returnAddress = 'app.steady.mobile:/sign-in'

const loopback = new Set(['127.0.0.1', 'localhost', '10.0.2.2'])
/** The page of Google that sso names, or null for what no browser should open. */
export function googlePage(address: string) {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  // Only the stand-in of the checks is without HTTPS.
  const isSafe =
    url.protocol === 'https:' || (url.protocol === 'http:' && loopback.has(url.hostname))
  return isSafe ? url.href : null
}

/**
 * What became of the browser: it has come back with an address; it was closed, and nothing comes back any more;
 * the person is in Steady again, and may still return to it; or the system has not opened it.
 */
export type BrowserEnd =
  | { kind: 'returned'; address: string }
  | { kind: 'closed' }
  | { kind: 'left' }
  | { kind: 'failed' }

function endOf(result: WebBrowserAuthSessionResult): BrowserEnd | null {
  // An address that opens Android is one of the system: `+native-intent` has it already.
  if (Platform.OS === 'android') return result.type === 'success' ? null : { kind: 'left' }
  if (result.type === 'success') return { kind: 'returned', address: result.url }
  // `dismiss` is the answer to `closeBrowser`.
  return result.type === WebBrowserResultType.DISMISS ? null : { kind: 'closed' }
}

/**
 * Opens the browser of the system over Steady, which has the accounts of Google the person is signed in to: the
 * sign-in session of iOS, and the tab of the default browser on Android. Neither tells that it is open, so what
 * comes of it goes to `onEnd`.
 */
export function openBrowser(page: string, onEnd: (end: BrowserEnd) => void) {
  openAuthSessionAsync(page, returnAddress).then(
    (result) => {
      const end = endOf(result)
      if (end) onEnd(end)
    },
    // After whoever asked for it knows that it was asked.
    () => setTimeout(() => onEnd({ kind: 'failed' })),
  )
}

/** Android cannot close its tab; the person does, or the return. */
export function closeBrowser() {
  if (Platform.OS === 'ios') dismissAuthSession()
}
