import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { router } from 'expo-router'
import { runInAction } from 'mobx'
import { accountStore } from '@/modules/account'
import { WorkspacePage } from '@/pages/workspace-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  Stack: { Screen: () => null },
  usePathname: () => '/',
}))
// Today of the account is not reached until the device knows whose tasks to open.
jest.mock('@/modules/tasks', () => ({
  ListHeading: () => null,
  ListsButton: () => null,
  TaskListView: () => null,
  TasksProvider: ({ children }: { children: unknown }) => children,
  NewTask: () => null,
  TaskNotice: () => null,
  SearchButton: () => null,
  moduleNames: {},
  useRestoredTasks: () => ({ module: 'tasks' }),
}))
jest.mock('@/modules/assistant', () => ({
  AssistantProvider: ({ children }: { children: unknown }) => children,
  AssistantChatScreen: () => null,
  useAssistant: () => ({ assistant: null }),
}))
jest.mock('@/modules/calendar', () => ({ CalendarScreen: () => null }))
jest.mock('@/modules/settings', () => ({
  SettingsProvider: ({ children }: { children: unknown }) => children,
  SettingsScreen: () => null,
  settingsTitles: {},
  useSettingsPlace: () => ({ page: null }),
}))
jest.mock('@/modules/guest-import', () => ({ guestImports: { isAsking: false } }))
jest.mock('@/modules/report', () => ({ ReportScreen: () => null }))
jest.mock('@/modules/focus', () => ({
  FocusProvider: ({ children }: { children: unknown }) => children,
  FocusScreen: () => null,
  FocusOver: () => null,
  SessionIndicator: () => null,
  useFocus: () => ({ session: null }),
}))
const mockKeychain = jest.fn<Promise<string | null>, [string]>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: (key: string) => mockKeychain(key),
  setItemAsync: async () => {},
}))

test('Today offers to check the account again when the device could not read it', async () => {
  mockKeychain.mockRejectedValueOnce(new Error('Keychain is locked'))
  await render(<WorkspacePage />)
  await act(() => accountStore.restore())
  expect(accountStore.ready).toBe(false)
  mockKeychain.mockResolvedValue(null)
  await act(() => fireEvent.press(screen.getByTestId('retry-account-check')))
  expect(accountStore.ready).toBe(true)
  expect(screen.queryByTestId('retry-account-check')).toBeNull()
})

test('Today opens the sign-in once sso has closed the session', async () => {
  await render(<WorkspacePage />)
  expect(router.push).not.toHaveBeenCalled()
  await act(() =>
    runInAction(() => {
      accountStore.needsSignIn = true
    }),
  )
  expect(router.push).toHaveBeenCalledWith('/account')
})
