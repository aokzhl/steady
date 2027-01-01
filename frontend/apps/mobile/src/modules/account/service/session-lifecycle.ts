import * as Network from 'expo-network'
import { useEffect } from 'react'
import { AppState, Linking } from 'react-native'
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
    // The router asks for the address that has started the app too, but gives up after 150 ms: a slow Android
    // takes longer, and the sign-in would be lost. Twice the same address does no harm.
    void Linking.getInitialURL()
      .then((address) => address && takeSignInAddress(address))
      .catch(() => {})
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
