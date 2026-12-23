import AsyncStorage from '@react-native-async-storage/async-storage'

const key = 'steady.guest-import'
const questionKey = 'steady.guest-question'

async function keep(name: string, value: string | null) {
  try {
    await (value === null ? AsyncStorage.removeItem(name) : AsyncStorage.setItem(name, value))
  } catch (error) {
    console.error('Steady guest import', error)
  }
}
async function kept(name: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(name)
  } catch {
    return null
  }
}

/**
 * Whether a move of the guest has begun and not ended, apart from the file of the guest: that one tells
 * nothing when it cannot be read. What cannot be kept here only leaves such a failure untold.
 */
export const begunMove = {
  is: async () => (await kept(key)) !== null,
  set: (begun: boolean) => keep(key, begun ? 'begun' : null),
}

/**
 * The account whose guest was not answered yet: the system may end the app with the question on screen, and
 * the next start asks it again.
 */
export const openQuestion = {
  of: () => kept(questionKey),
  set: (account: string | null) => keep(questionKey, account),
}
