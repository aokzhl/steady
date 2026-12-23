import AsyncStorage from '@react-native-async-storage/async-storage'

const demoTaskKey = 'steady.today.demo.'

/**
 * Removes the demo task that versions before real guest tasks kept in AsyncStorage, one key per
 * owner. Its value is not carried over: the guest starts with an empty Today.
 */
export async function removeDemoTasks() {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith(demoTaskKey))
  if (keys.length > 0) await AsyncStorage.multiRemove(keys)
}
