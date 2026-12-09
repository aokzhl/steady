import * as Network from 'expo-network'
import { useEffect } from 'react'
import { AppState } from 'react-native'
import { accountStore } from '../model/account-store'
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
