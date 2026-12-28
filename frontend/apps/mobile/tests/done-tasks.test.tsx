import { act, fireEvent, screen } from '@testing-library/react-native'
import { accountStore } from '@/modules/account'
import { device, type fakeSpace } from './fake-task-space'
import { aProject, openLists, press, showList, stopApp } from './task-page'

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

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  device.reset()
  await accountStore.restore()
})
afterEach(() => {
  stopApp()
  jest.useRealTimers()
})

const house = aProject('Дом')
/** So many tasks done one after another, the first one the last. */
const done = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    title: `Дело ${index + 1}`,
    project: house,
    completed: true,
    completedAt: new Date(Date.UTC(2026, 11, 20) - index * 60_000).toISOString(),
  }))
const rows = () => screen.queryAllByTestId('task-title').length
const count = () => screen.getByTestId('found-count').props.children as string

const rowHeight = 60
/** The screen lays its rows out: the list is as high as they are. */
const grow = () =>
  act(() =>
    fireEvent(screen.getByTestId('screen-content'), 'contentSizeChange', 390, rows() * rowHeight),
  )
/** The same for the first time, with room for ten rows. */
async function layOut() {
  const layout = { nativeEvent: { layout: { height: 600 } } }
  await act(() => fireEvent(screen.getByTestId('screen-content'), 'layout', layout))
  await grow()
}
const scrollTo = (y: number) =>
  act(() =>
    fireEvent.scroll(screen.getByTestId('screen-content'), {
      nativeEvent: { contentOffset: { x: 0, y } },
    }),
  )

test('«Выполненные» read on as the user comes near their end, part by part', async () => {
  await openLists(done(250), [house])
  await showList('Выполненные')
  await layOut()
  expect(rows()).toBe(100)
  await scrollTo(3000)
  expect(rows()).toBe(100)
  await scrollTo(4700)
  expect(rows()).toBe(200)
  // The next part waits for the user to go on.
  await grow()
  expect(rows()).toBe(200)
  await scrollTo(10_700)
  expect(rows()).toBe(250)
  await grow()
  await scrollTo(14_400)
  expect(rows()).toBe(250)
})

test('the period «Выполненные» of a project tells that there are more tasks than it has read', async () => {
  await openLists(done(101), [house])
  await showList(/^Дом/)
  await press(/^Ещё периоды/)
  await act(() => fireEvent.press(screen.getByRole('radio', { name: 'Выполненные' })))
  expect(count()).toBe('100+ задач')
  await layOut()
  await scrollTo(5400)
  expect(count()).toBe('101 задача')
})

test('a short list has nothing to read on', async () => {
  await openLists(done(5), [house])
  await showList('Выполненные')
  await layOut()
  await scrollTo(0)
  expect(rows()).toBe(5)
  expect(new Set(device.asked)).toEqual(new Set([100]))
})

test('an old done task the search found opens its details and leaves the list as it was read', async () => {
  await openLists(done(150), [house])
  await showList('Выполненные')
  await layOut()
  await press('Поиск')
  await act(() => fireEvent.changeText(screen.getByTestId('search-query'), 'Дело 149'))
  await act(async () => void (await jest.advanceTimersByTimeAsync(1000)))
  await press(/^Дело 149/)
  expect(screen.getByLabelText('Название задачи')).toHaveDisplayValue('Дело 149')
  await press('Назад')
  expect(rows()).toBe(100)
})
