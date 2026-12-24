import { act, fireEvent, screen } from '@testing-library/react-native'
import { KeyboardController } from 'react-native-keyboard-controller'
import { accountStore } from '@/modules/account'
import { tasksFor } from '@/modules/task-space'
import { isGone } from '@/shared/ui/sheet-motion'
import { device, fakeSpace } from './fake-task-space'
import { openLists, pressBack, showList, stopApp, underSheets } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}))
jest.mock('@powersync/react-native', () => ({
  PowerSyncDatabase: jest.fn((options: unknown) => ({ options })),
}))
jest.mock('@steady/task-sync', () => ({
  openAccountTasks: jest.fn(),
  openGuestTasks: ({ database }: { database: unknown }) =>
    jest.requireActual<{ fakeSpace: typeof fakeSpace }>('./fake-task-space').fakeSpace(database, {
      state: 'local',
    }),
}))
// The other tests see the end of every movement at once. Here what leaves takes its time.
jest.mock('@/shared/lib/motion', () => ({
  ...jest.requireActual<object>('@/shared/lib/motion'),
  instant: false,
  useReducedMotion: () => false,
}))

const today = '2026-12-23'

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 23, 10, 0) })
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

const later = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))
const box = (name: RegExp) => screen.getByRole('checkbox', { name })

test('two quick marks that could not be written both go', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openLists([
    { title: 'Раз', scheduledOn: today },
    { title: 'Два', scheduledOn: today },
  ])
  await later(500)
  device.failWrites = true
  await act(() => {
    fireEvent.press(box(/Раз/))
    fireEvent.press(box(/Два/))
  })
  await later(1000)
  expect(box(/Раз/)).not.toBeChecked()
  expect(box(/Два/)).not.toBeChecked()
})

test.each([0, 100, 300, 600, 3000])(
  'a task marked here and opened anew elsewhere %i ms later is open in the list',
  async (gap) => {
    await openLists([
      { title: 'Раз', scheduledOn: today },
      { title: 'Два', scheduledOn: today },
    ])
    await later(500)
    await showList(/^Входящие/)
    await later(2500)
    await act(() => fireEvent.press(box(/Раз/)))
    await later(gap)
    await act(async () => tasksFor('guest').setCompleted('occurrence-0', false))
    await later(3000)
    expect(box(/Раз/)).not.toBeChecked()
  },
)

test('a sheet takes the keyboard with it only if it is for its own field', async () => {
  const dismiss = jest.mocked(KeyboardController.dismiss)
  const openForm = async () => {
    await act(() => fireEvent.press(screen.getByTestId('new-task')))
    await later(500)
  }
  /** The field tells the window around it, as on a phone. */
  const focus = () => {
    let around = screen.getByTestId('new-task-title').parent
    while (around && !around.props.onFocusCapture) around = around.parent
    return act(() => around!.props.onFocusCapture())
  }
  await openLists([])
  await later(500)
  await openForm()
  dismiss.mockClear()
  await pressBack()
  await later(2000)
  expect(dismiss).not.toHaveBeenCalled()
  await openForm()
  await focus()
  await pressBack()
  expect(screen.queryByTestId('new-task-title')).toBeNull()
  // It is still on its way.
  expect(screen.queryByTestId('new-task-title', underSheets)).not.toBeNull()
  await later(2000)
  expect(dismiss).toHaveBeenCalledTimes(1)
  expect(screen.queryByTestId('new-task-title', underSheets)).toBeNull()
})

test('a sheet that was thrown away is gone as it leaves the screen, also without a home indicator', () => {
  // `pulled` ends where the sheet does, and the home indicator is what would be over that.
  expect(isGone(1, 700, 700)).toBe(true)
  expect(isGone(1, 300, 700)).toBe(false)
  expect(isGone(0, 0, 700)).toBe(true)
  expect(isGone(1, 0, 0)).toBe(false)
})
