import * as Network from 'expo-network'
import { onReturn } from '@/shared/lib/app-return'

/**
 * Tells whether the phone has a network: now, with every change and as the app comes back. Whether the internet is
 * reachable is not asked: Android judges that by a server of Google, which some networks do not let through.
 */
export function watchOnline(listener: (isOnline: boolean) => void) {
  let isWatched = true
  const tell = ({ isConnected }: Network.NetworkState) => {
    if (isWatched) listener(isConnected !== false)
  }
  // What cannot be told is no reason to keep the user from sending.
  const read = () => void Network.getNetworkStateAsync().then(tell, () => tell({}))
  read()
  const changes = Network.addNetworkStateListener(tell)
  const unfollow = onReturn(read)
  return () => {
    isWatched = false
    changes.remove()
    unfollow()
  }
}
