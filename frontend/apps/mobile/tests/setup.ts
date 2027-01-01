// Screens read the safe area that the device reports; tests render without a native window.
jest.mock(
  'react-native-safe-area-context',
  () =>
    jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default,
)
// Every movement is at its end at once, and a window that was closed is gone.
jest.mock('@/shared/lib/motion', () => ({
  ...jest.requireActual<object>('@/shared/lib/motion'),
  instant: true,
}))
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'))
jest.mock('react-native-keyboard-controller', () =>
  jest.requireActual('react-native-keyboard-controller/jest'),
)
// Nothing is pulled with a finger here.
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: { children: unknown }) => children,
  GestureDetector: ({ children }: { children: unknown }) => children,
  usePanGesture: () => ({}),
  useNativeGesture: () => ({}),
}))
jest.mock('react-native/Libraries/Utilities/BackHandler', () => ({
  __esModule: true,
  default: jest.requireActual('./fake-phone').backHandler,
}))
// The native editor of the note cannot be typed in; see `noteEditor` in the stand-in.
jest.mock('react-native-enriched-html', () => jest.requireActual('./fake-note-editor'))
jest.mock('expo-network', () => jest.requireActual('./fake-phone').network)
// The native random numbers: every id is another one, as on a device.
jest.mock('expo-crypto', () => {
  const crypto = jest.requireActual<typeof import('node:crypto')>('node:crypto')
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    randomUUID: () => crypto.randomUUID(),
    getRandomBytes: (count: number) => new Uint8Array(crypto.randomBytes(count)),
    digest: async (_algorithm: string, data: Uint8Array) =>
      new Uint8Array(crypto.createHash('sha256').update(data).digest()).buffer,
  }
})
jest.mock('expo-web-browser', () => jest.requireActual('./fake-phone').webBrowser)
// The native clock: here it goes along with the fake timers. `phone.clockMoved` is by how much the user
// moved the other one, `Date.now()`.
jest.mock('@/shared/lib/steady-clock', () => ({
  steadyNow: () =>
    Date.now() - jest.requireActual<typeof import('./fake-phone')>('./fake-phone').phone.clockMoved,
}))
jest.mock('expo-notifications', () => jest.requireActual('./fake-phone').notifications)
jest.mock(
  '@react-native-async-storage/async-storage',
  () => jest.requireActual('./fake-phone').storage,
)
// What Node has and Hermes on iPhone does not, as a simulator tells: a call of it ends the screen.
for (const name of [
  'PluralRules',
  'RelativeTimeFormat',
  'ListFormat',
  'Segmenter',
  'DurationFormat',
  'DisplayNames',
  'Locale',
  'supportedValuesOf',
])
  Reflect.deleteProperty(Intl, name)
Reflect.deleteProperty(Array.prototype, 'toSorted')
// What the phone keeps for itself, read at once.
jest.mock('@op-engineering/op-sqlite', () => {
  const { phone } = jest.requireActual<typeof import('./fake-phone')>('./fake-phone')
  return {
    Storage: class {
      getItemSync = (key: string) => phone.kept.get(key)
      setItemSync(key: string, value: string) {
        if (phone.full) throw new Error('disk is full')
        phone.kept.set(key, value)
      }
    },
  }
})
