import { createHash, randomBytes } from 'node:crypto'

import {
  createProviderApi,
  createProviderSignIn,
  type ProviderAnswer,
  type ProviderPurpose,
} from '@steady/native-session/provider'

import { createProviderSecret } from '../api/provider-secret'
import type { createDesktopSession } from './account-session'

/** Where the page of sso sends the browser back to: the id of the app as a scheme, see `electron-builder.yml`. */
export const returnAddress = 'app.steady.desktop:/sign-in'

const loopback = new Set(['127.0.0.1', 'localhost'])
/** The page of Google that sso names, or null for what no browser should open. */
export function googlePage(address: string) {
  const url = URL.canParse(address) ? new URL(address) : null
  // Only the stand-in of the checks is without HTTPS.
  const isSafe =
    url?.protocol === 'https:' || (url?.protocol === 'http:' && loopback.has(url.hostname))
  return isSafe ? url!.href : null
}

type GoogleAccountParts = {
  /** The address of sso. */
  origin: string
  session: ReturnType<typeof createDesktopSession>
  /** Opens the browser of the system. */
  openBrowser: (address: string) => Promise<void>
  onReturn: (purpose: ProviderPurpose, answer: ProviderAnswer) => void
}

/** The sign-in through Google and «Способы входа» on the Mac. */
export function createGoogleAccount({
  origin,
  session,
  openBrowser,
  onReturn,
}: GoogleAccountParts) {
  return createProviderSignIn({
    api: createProviderApi({
      origin,
      fetch: (request) => fetch(request, { signal: AbortSignal.timeout(15_000) }),
    }),
    session: session.forProvider,
    app: 'mac',
    returnAddress,
    async openBrowser(address) {
      const page = googlePage(address)
      if (page === null) throw new Error('Неизвестный адрес входа.')
      await openBrowser(page)
    },
    secret: createProviderSecret(),
    randomBytes: (count) => new Uint8Array(randomBytes(count)),
    sha256: async (text) => new Uint8Array(createHash('sha256').update(text).digest()),
    onReturn,
  })
}
