import { getLinkingURL } from 'expo-linking'
import * as Network from 'expo-network'
import { useEffect } from 'react'
import { AppState } from 'react-native'
import { accountStore } from '../model/account-store'
import { takeSignInAddress } from '../model/google-sign-in'
import { mobileSession } from './mobile-session'

export function useSessionLifecycle() {
  useEffect(() => {
    const flush = () => {
      // Failed deliveries stay in the Keychain for the next attempt.
      void mobileSession.flushRevocations().catch(() => {})
    }
    const resume = () => {
      flush()
      void accountStore.restore()
    }
    resume()
    // The router does not get every address that starts the app: one that comes before the code of the app runs, as
    // when Android has ended Steady and gives the address to its window of before, is known only here. The same
    // address twice does no harm.
    const address = getLinkingURL()
    if (address !== null) takeSignInAddress(address)
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') resume()
    })
    const network = Network.addNetworkStateListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) resume()
    })
    // The network may stay online while sso is temporarily unavailable.
    const retry = setInterval(() => {
      if (AppState.currentState === 'active') flush()
    }, 30_000)
    return () => {
      app.remove()
      network.remove()
      clearInterval(retry)
    }
  }, [])
}
