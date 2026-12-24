// Screens read the safe area that the device reports; tests render without a native window.
jest.mock(
  'react-native-safe-area-context',
  () =>
    jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default,
)
// The native editor of the note cannot be typed in; see `noteEditor` in the stand-in.
jest.mock('react-native-enriched-html', () => jest.requireActual('./fake-note-editor'))
// The native random numbers: every id is another one, as on a device.
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual<typeof import('node:crypto')>('node:crypto').randomUUID(),
}))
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
