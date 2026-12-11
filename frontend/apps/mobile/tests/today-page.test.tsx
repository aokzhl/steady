import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { accountStore } from '@/modules/account'
import { TodayPage } from '@/pages/today-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  Stack: { Screen: () => null },
  usePathname: () => '/today',
}))
// Today of the account is not reached until the device knows whose tasks to open.
jest.mock('@/modules/tasks', () => ({ TodayTasks: () => null }))
const mockKeychain = jest.fn<Promise<string | null>, [string]>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: (key: string) => mockKeychain(key),
  setItemAsync: async () => {},
}))

test('Today offers to check the account again when the device could not read it', async () => {
  mockKeychain.mockRejectedValueOnce(new Error('Keychain is locked'))
  await render(<TodayPage />)
  await act(() => accountStore.restore())
  expect(accountStore.ready).toBe(false)
  mockKeychain.mockResolvedValue(null)
  await act(() => fireEvent.press(screen.getByTestId('retry-account-check')))
  expect(accountStore.ready).toBe(true)
  expect(screen.queryByTestId('retry-account-check')).toBeNull()
})
