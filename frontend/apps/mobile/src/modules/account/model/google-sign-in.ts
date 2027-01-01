import {
  createProviderSignIn,
  type ProviderAnswer,
  type ProviderProblem,
  type ProviderPurpose,
} from '@steady/native-session/provider'
import { GoogleSignIn, SignInMethodsStore } from '@steady/stores'
import { CryptoDigestAlgorithm, digest, getRandomBytes } from 'expo-crypto'
import { observable, runInAction } from 'mobx'
import { Platform } from 'react-native'
import { providerSecret } from '../api/provider-secret'
import { providerClient } from '../api/session-client'
import {
  closeBrowser,
  googlePage,
  openBrowser,
  returnAddress,
  type BrowserEnd,
} from '../api/sign-in-browser'
import { sessionForProvider } from '../service/mobile-session'
import { accountStore } from './account-store'

/** The exchange with sso. Its answers have no token, code or secret: those stay in this module. */
const provider = createProviderSignIn({
  api: providerClient,
  session: sessionForProvider,
  app: Platform.OS === 'android' ? 'android' : 'iphone',
  returnAddress,
  async openBrowser(address) {
    const page = googlePage(address)
    if (page === null) throw new Error('Неизвестный адрес входа.')
    openBrowser(page, browserEnded)
  },
  secret: providerSecret,
  randomBytes: getRandomBytes,
  sha256: async (text) =>
    new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(text))),
  onReturn,
})

const api = {
  ...provider,
  async cancel() {
    closeBrowser()
    await provider.cancel()
  },
}

// One of each for the app: the browser may come back to a page that is not open.

/** «Продолжить с Google» of the page of the account. */
export const googleSignIn = new GoogleSignIn(api)

/** «Способы входа» of the account. */
export const signInMethods = new SignInMethodsStore({
  ...api,
  onSessionEnded: () => void accountStore.restore(),
})

function take(purpose: ProviderPurpose, answer: ProviderAnswer) {
  if (purpose === 'signIn') googleSignIn.take(answer)
  else void signInMethods.take(answer)
}

/** What the step that waits for the browser makes of its end. It may be over already: then nothing waits. */
function browserEnded(end: BrowserEnd) {
  if (end.kind === 'returned') return void takeLastAddress(end.address)
  // On Android the person may have only looked into Steady: the tab is there, so its secret stays, and a return
  // still finishes the sign-in.
  if (end.kind !== 'left') void provider.cancel().catch(() => {})
  giveUp(end.kind === 'failed' ? 'no_browser' : 'cancelled')
}
/** What the browser has come back with. It is closed by that, so nothing else comes if the address is of no use. */
async function takeLastAddress(address: string) {
  if (await provider.returned(address).catch(() => false)) return
  // Android gives its address to `takeSignInAddress` too, which may have gone on with it.
  if (googleSignIn.step !== 'waiting' && !signInMethods.isWaiting) return
  void provider.cancel().catch(() => {})
  giveUp('invalid_sign_in')
}
function giveUp(reason: ProviderProblem) {
  if (googleSignIn.step === 'waiting') take('signIn', { step: 'failed', reason })
  if (signInMethods.isWaiting) take('link', { step: 'failed', reason })
}

/** Signs the device in to the account Google leads to; null if it has been given up. */
export const enterOpened = provider.enter

const scheme = returnAddress.slice(0, returnAddress.indexOf(':') + 1)
/**
 * Takes an address the system has opened Steady with, also to start it anew. Whether it has the scheme of the
 * sign-in: no screen is at such an address, whatever comes of it.
 */
export function takeSignInAddress(address: string) {
  if (!address.startsWith(scheme)) return false
  void provider.returned(address).catch(() => {})
  return true
}

/** Whether the browser has brought something that no page of the account has taken up yet. */
const unseen = observable.box(false)
/**
 * For the other screens: the browser has come back to Steady that was started anew, or after the page of the
 * account was closed. That page has to open and go on.
 */
export const hasReturned = () => unseen.get()
/** The page of the account is open: it shows what comes. */
export const seeReturn = () => runInAction(() => unseen.set(false))

function onReturn(purpose: ProviderPurpose, answer: ProviderAnswer) {
  runInAction(() => unseen.set(true))
  take(purpose, answer)
}
