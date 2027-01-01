import { GoogleSignIn, SignInMethodsStore } from '@steady/stores'
import { googleApi } from '@/shared/api'
import { currentAccount } from './current-account'

// One of each for the window: another account shows its parts anew, and the browser may come back after that.

/** «Продолжить с Google» of the account dialog. */
export const googleSignIn = new GoogleSignIn(googleApi)

/** «Способы входа» of the settings. */
export const signInMethods = new SignInMethodsStore({
  readMethods: () => googleApi.readMethods(),
  start: (purpose) => googleApi.start(purpose),
  cancel: () => googleApi.cancel(),
  unlink: () => googleApi.unlink(),
  requestPasswordCode: (email) => googleApi.requestPasswordCode(email),
  setPassword: (entry) => googleApi.setPassword(entry),
  onSessionEnded: () => void currentAccount.refresh(),
})
