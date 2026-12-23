import AsyncStorage from '@react-native-async-storage/async-storage'

const key = 'steady.guest-import'

/**
 * Whether a move of the guest has begun and not ended, apart from the file of the guest: that one tells
 * nothing when it cannot be read. What cannot be kept here only leaves such a failure untold.
 */
export const begunMove = {
  async is() {
    try {
      return (await AsyncStorage.getItem(key)) !== null
    } catch {
      return false
    }
  },
  async set(begun: boolean) {
    try {
      await (begun ? AsyncStorage.setItem(key, 'begun') : AsyncStorage.removeItem(key))
    } catch (error) {
      console.error('Steady guest import', error)
    }
  },
}
