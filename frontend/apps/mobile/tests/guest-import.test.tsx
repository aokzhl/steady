import type { GuestImportOffer, GuestImportStatus } from '@steady/task-sync'
import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { runInAction } from 'mobx'
import { accountStore } from '@/modules/account'
import { GuestImportPage, guestImports } from '@/modules/guest-import'
import { followWorkspaceTasks, guestMoveEnds } from '@/modules/task-space'
import { Window } from '@/shared/ui/window'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
const mockKept = new Map<string, string>()
jest.mock('@react-native-async-storage/async-storage', () => ({
  getAllKeys: async () => [],
  multiRemove: async () => {},
  getItem: async (key: string) => mockKept.get(key) ?? null,
  setItem: async (key: string, value: string) => void mockKept.set(key, value),
  removeItem: async (key: string) => void mockKept.delete(key),
}))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}))
/** What is done with the files, in order. */
const mockLog: string[] = []
jest.mock('@powersync/react-native', () => ({
  PowerSyncDatabase: jest.fn(({ database }: { database: { dbLocation: string } }) => {
    const file = database.dbLocation.slice(0, 10)
    mockLog.push('open ' + file)
    return { file, close: async () => void mockLog.push('close ' + file) }
  }),
}))
const mockPackage = {
  status: jest.fn<Promise<GuestImportStatus>, []>(),
  move: jest.fn<Promise<void>, []>(),
  leave: jest.fn<Promise<void>, []>(),
  mark: jest.fn<Promise<{ id: string; account: string } | null>, []>(),
}
jest.mock('@steady/task-sync', () => {
  const space = (file: string) => ({
    suspendSession: async () => void mockLog.push('pause ' + file),
    close: async () => void mockLog.push('end ' + file),
    watchFirstLoad: () => () => {},
  })
  return {
    openGuestTasks: () => space('guest'),
    openAccountTasks: ({ owner }: { owner: string }) => space('accounts/' + owner[0]),
    readGuestImport: () => mockPackage.mark(),
    settleGuestImport: async () => void mockLog.push('settle'),
    guestImportStatus: () => mockPackage.status(),
    importGuest: () => mockPackage.move(),
    finishGuestImport: () => mockPackage.leave(),
    untilFirstLoad: async () => {},
  }
})

const a = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'a@example.test' }
const b = { id: '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78', email: 'b@example.test' }
const offer: GuestImportOffer = {
  ...{ tasks: 2, deleted: 0, projects: 1, labels: 0, results: 1, settings: true },
}
const nothing: GuestImportStatus = { begun: null, offer: null }
const failed = 'Не удалось перенести данные. Повторите попытку.'

let stops: (() => void)[] = []
/** The app starts with whoever has the workspace. */
async function startApp() {
  await render(<GuestImportPage />)
  await act(async () => {
    stops = [followWorkspaceTasks(), guestImports.follow()]
  })
}
/** The system ends the app and it starts again, with a store of its own. */
async function restartApp() {
  await screen.unmount()
  await stopApp()
  Object.assign(guestImports, { asksGuest: false, lookedAt: null, before: null })
  runInAction(() => {
    guestImports.shown = null
  })
  await startApp()
  await act(async () => guestImports.looked())
}
async function stopApp() {
  stops.reverse().forEach((stop) => stop())
  stops = []
  await guestMoveEnds()
}
const signIn = (account: typeof a | null, { confirmed = true } = {}) =>
  act(async () => {
    runInAction(() => {
      accountStore.account = account
      accountStore.confirmed = account !== null && confirmed
    })
    await guestImports.looked()
  })
const tap = (id: string) => act(async () => void fireEvent.press(screen.getByTestId(id)))
const page = () => screen.queryByTestId('guest-import')
const title = () => page()?.props.children as string | undefined
/** A promise the test settles. */
function held() {
  let done = () => {}
  let fail: (error: Error) => void = () => {}
  const promise = new Promise<void>((resolve, reject) => {
    done = resolve
    fail = reject
  })
  return {
    promise,
    done: () => act(async () => done()),
    fail: () => act(async () => fail(new Error('full'))),
  }
}

beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  mockKept.clear()
  mockLog.length = 0
  mockPackage.status.mockReset().mockResolvedValue({ begun: null, offer })
  mockPackage.move.mockReset().mockResolvedValue()
  mockPackage.leave.mockReset().mockResolvedValue()
  mockPackage.mark.mockReset().mockResolvedValue(null)
  await accountStore.restore()
})
afterEach(async () => {
  await signIn(null)
  await stopApp()
  jest.restoreAllMocks()
})

test('a guest who signs in is asked, and the files are worked with one after another', async () => {
  await startApp()
  expect(page()).toBeNull()
  mockPackage.move.mockImplementation(async () => void mockLog.push('move'))
  await signIn(a)
  expect(title()).toBe('Перенести гостевые данные в аккаунт?')
  expect(screen.getByText('a@example.test')).toBeOnTheScreen()
  expect(
    screen.getAllByTestId('guest-import-line').map((line) => line.props.accessibilityLabel),
  ).toEqual(['Задачи: 2 задачи', 'Результаты: 1 результат', 'Настройки помодоро: Перенести'])
  await tap('move-guest')
  expect(page()).toBeNull()
  expect(mockKept.size).toBe(0)
  // The space of the guest is closed before their file is opened for the move.
  expect(mockLog).toEqual([
    ...['open guest', 'pause guest', 'open accounts/e', 'end guest'],
    ...['open guest', 'close guest', 'open guest', 'move', 'close guest'],
  ])
})

test('left with the guest nothing is moved, and the next sign-in asks again', async () => {
  await startApp()
  await signIn(a)
  await tap('leave-guest')
  expect(page()).toBeNull()
  expect(mockPackage.leave).not.toHaveBeenCalled()
  // The app comes back: Focus confirms the account once more.
  await signIn(a, { confirmed: false })
  await signIn(a)
  expect(page()).toBeNull()
  await signIn(null)
  await signIn(a)
  expect(title()).toBe('Перенести гостевые данные в аккаунт?')
  expect(mockPackage.move).not.toHaveBeenCalled()
})

test('a question the system closed with the app is asked again, until it is answered', async () => {
  await startApp()
  await signIn(a)
  await restartApp()
  expect(title()).toBe('Перенести гостевые данные в аккаунт?')
  await tap('leave-guest')
  await restartApp()
  expect(page()).toBeNull()

  // It is of the account the guest signed in to.
  await signIn(null)
  await signIn(a)
  await restartApp()
  await tap('move-guest')
  expect(mockKept.size).toBe(0)
  await restartApp()
  expect(page()).toBeNull()
})

test('the page waits until the sheets are closed, and stays once it is open', async () => {
  jest.useFakeTimers()
  await startApp()
  const withSheet = (
    <>
      <GuestImportPage />
      <Window visible />
    </>
  )
  await screen.rerender(withSheet)
  await signIn(a)
  expect(page()).toBeNull()
  await screen.rerender(<GuestImportPage />)
  expect(page()).toBeNull()
  await act(async () => void jest.advanceTimersByTime(1000))
  expect(title()).toBe('Перенести гостевые данные в аккаунт?')
  await screen.rerender(withSheet)
  expect(page()).not.toBeNull()
  await screen.rerender(<GuestImportPage />)
  await act(async () => void jest.advanceTimersByTime(1000))
  jest.useRealTimers()
})

test('a guest with nothing, and one who had signed in before, are not asked', async () => {
  mockPackage.status.mockResolvedValue(nothing)
  await startApp()
  await signIn(a)
  expect(page()).toBeNull()
  mockPackage.status.mockResolvedValue({ begun: null, offer })
  await signIn(b)
  expect(page()).toBeNull()
})

test('the question waits until Focus confirms the account', async () => {
  await startApp()
  await signIn(a, { confirmed: false })
  expect(page()).toBeNull()
  await signIn(a)
  expect(title()).toBe('Перенести гостевые данные в аккаунт?')
})

test('nothing closes the page in the middle of a move, and a failure is told', async () => {
  const { promise, fail } = held()
  mockPackage.move.mockReturnValueOnce(promise)
  await startApp()
  await signIn(a)
  await tap('move-guest')
  expect(screen.getByRole('button', { name: 'Переносим…' })).toBeDisabled()
  expect(screen.getByTestId('page-back')).toBeDisabled()
  expect(screen.getByTestId('leave-guest')).toBeDisabled()
  expect([...mockKept.keys()]).toContain('steady.guest-import')
  // The system back asks for the same.
  await act(async () => guestImports.close())
  expect(page()).not.toBeNull()
  mockPackage.status.mockResolvedValue({ begun: 'agreed', offer })
  await fail()
  expect(screen.getByText(failed)).toBeOnTheScreen()

  // Taking the consent back may fail as well.
  mockPackage.leave.mockRejectedValueOnce(new Error('locked'))
  await tap('leave-guest')
  expect(screen.getByText(/^Не удалось отменить перенос/)).toBeOnTheScreen()
  await tap('leave-guest')
  expect(page()).toBeNull()
  expect(mockPackage.leave).toHaveBeenCalledTimes(2)
  expect(mockKept.size).toBe(0)
})

test('«←» after a failure keeps the consent', async () => {
  mockPackage.move.mockRejectedValueOnce(new Error('full'))
  await startApp()
  await signIn(a)
  mockPackage.status.mockResolvedValue({ begun: 'agreed', offer })
  await tap('move-guest')
  await tap('page-back')
  expect(page()).toBeNull()
  expect(mockPackage.leave).not.toHaveBeenCalled()
  expect(mockKept.size).toBe(1)
})

test('with everything in the account there is only «Повторить»', async () => {
  mockPackage.move.mockRejectedValueOnce(new Error('full'))
  await startApp()
  await signIn(a)
  mockPackage.status.mockResolvedValue({ begun: 'taken', offer })
  await tap('move-guest')
  expect(screen.getByText(/^Перенос почти закончен/)).toBeOnTheScreen()
  expect(screen.queryByTestId('leave-guest')).toBeNull()
  expect(screen.queryByTestId('guest-import-line')).toBeNull()
  await tap('move-guest')
  expect(page()).toBeNull()
})

test.each(['agreed', 'taken'] as const)(
  'a move the system broke off (%s) goes on by itself with the next start',
  async (begun) => {
    mockKept.set('steady.guest-import', 'begun')
    mockPackage.status.mockResolvedValue({ begun, offer })
    const { promise, done } = held()
    mockPackage.move.mockReturnValueOnce(promise)
    await act(async () =>
      runInAction(() => {
        accountStore.account = a
      }),
    )
    await startApp()
    await act(async () => guestImports.looked())
    expect(title()).toBe('Перенос гостевых данных в аккаунт')
    expect(screen.getByRole('button', { name: 'Переносим…' })).toBeDisabled()
    expect(mockPackage.move).toHaveBeenCalledTimes(1)
    await done()
    expect(page()).toBeNull()
  },
)

test('a move into another account is settled before this one asks', async () => {
  mockPackage.mark.mockResolvedValue({ id: 'move', account: b.id })
  await startApp()
  await signIn(a)
  expect(mockLog).toContain('settle')
  expect(title()).toBe('Перенести гостевые данные в аккаунт?')
})

test('data that cannot be read are told only to whom it concerns', async () => {
  mockPackage.status.mockRejectedValue(new Error('locked'))
  await act(async () =>
    runInAction(() => {
      accountStore.account = a
    }),
  )
  await startApp()
  await act(async () => guestImports.looked())
  expect(page()).toBeNull()
  await signIn(null)
  await signIn(b)
  expect(screen.getByText(/^Не удалось прочитать гостевые данные/)).toBeOnTheScreen()
  expect(screen.queryByTestId('leave-guest')).toBeNull()
  mockPackage.status.mockResolvedValue({ begun: null, offer })
  await tap('move-guest')
  expect(title()).toBe('Перенести гостевые данные в аккаунт?')
})

test('an answer for an account that was left meanwhile shows nothing, and leaving waits for a move', async () => {
  const { promise, done } = held()
  mockPackage.move.mockImplementation(() => promise)
  await startApp()
  await signIn(a)
  await tap('move-guest')
  let ended = false
  void guestMoveEnds().then(() => (ended = true))
  await act(async () => {})
  expect(ended).toBe(false)
  mockLog.length = 0
  await act(async () =>
    runInAction(() => {
      accountStore.account = null
    }),
  )
  expect(page()).toBeNull()
  // The account is not closed under the move.
  expect(mockLog).toEqual(['pause accounts/e', 'open guest'])
  await done()
  expect(ended).toBe(true)
  await guestMoveEnds()
  expect(mockLog.slice(2)).toEqual(['close guest', 'end accounts/e'])
  expect(page()).toBeNull()
})
