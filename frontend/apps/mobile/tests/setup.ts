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
