import { act, fireEvent, screen } from '@testing-library/react-native'
import { router } from 'expo-router'
import { Appearance, BackHandler } from 'react-native'
import { runInAction } from 'mobx'
import { accountStore } from '@/modules/account'
import { themeChoice } from '@/modules/settings'
import { saveUnsavedInput } from '@/shared/lib/unsaved-input'
import { phone } from './fake-phone'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, restartApp, stopApp } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
const mockPath = { now: '/' }
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  usePathname: () => mockPath.now,
}))
// Nobody is signed in: the settings of the guest follow the same rules as an account's.
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}))
jest.mock('@powersync/react-native', () => ({
  PowerSyncDatabase: jest.fn((options: unknown) => ({ options })),
}))
jest.mock('@steady/task-sync', () => ({
  openAccountTasks: ({ database }: { database: unknown }) =>
    jest.requireActual<{ fakeSpace: typeof fakeSpace }>('./fake-task-space').fakeSpace(database, {
      state: 'confirmed',
    }),
  openGuestTasks: ({ database }: { database: unknown }) =>
    jest.requireActual<{ fakeSpace: typeof fakeSpace }>('./fake-task-space').fakeSpace(database, {
      state: 'local',
    }),
}))

const setScheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => {})
let backs: Parameters<typeof BackHandler.addEventListener>[1][] = []

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  backs = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    backs.push(handler)
    return { remove: () => backs.splice(backs.indexOf(handler), 1) } as never
  })
  mockPath.now = '/'
  phone.reset()
  device.reset()
  setScheme.mockClear()
  await accountStore.restore()
})

afterEach(async () => {
  stopApp()
  await act(async () =>
    runInAction(() => {
      accountStore.account = null
    }),
  )
  jest.useRealTimers()
})

const tap = (id: string) => act(() => fireEvent.press(screen.getByTestId(id)))
const type = (text: string) =>
  act(() => fireEvent.changeText(screen.getByTestId('profile-name'), text))
const systemBack = () => act(async () => void backs.at(-1)!({} as never))
const title = (name: string) => screen.queryByRole('header', { name })
const publish = () => act(async () => device.spaces.at(-1)!.publish())
async function openSettings() {
  await openLists()
  await tap('nav-more')
  await tap('nav-settings')
}

test('«Настройки» open over a module, and the way back leads to it', async () => {
  await openLists()
  await tap('nav-focus')
  await tap('nav-more')
  await tap('nav-settings')
  expect(title('Настройки')).toBeOnTheScreen()
  expect(screen.getByTestId('nav-more').props.accessibilityState).toMatchObject({ selected: true })
  await tap('settings-appearance')
  expect(title('Внешний вид')).toBeOnTheScreen()
  await systemBack()
  expect(title('Настройки')).toBeOnTheScreen()
  await tap('page-back')
  expect(screen.getByTestId('focus-dial')).toBeOnTheScreen()
  // A restart opens the module, not the settings.
  await tap('nav-more')
  await tap('nav-settings')
  await restartApp()
  expect(title('Настройки')).toBeNull()
  expect(screen.getByTestId('focus-dial')).toBeOnTheScreen()
})

test('the theme holds at once and for the next start, which begins with it', async () => {
  await openSettings()
  expect(screen.getByRole('button', { name: 'Внешний вид: Как в системе' })).toBeOnTheScreen()
  await tap('settings-appearance')
  await tap('theme-dark')
  expect(setScheme).toHaveBeenLastCalledWith('dark')
  expect(screen.getByRole('radio', { name: 'Тёмная' })).toBeChecked()
  setScheme.mockClear()
  themeChoice.restore()
  expect(setScheme.mock.calls).toEqual([['dark']])
  await tap('theme-system')
  expect(setScheme).toHaveBeenLastCalledWith('auto')
  phone.full = true
  await tap('theme-light')
  expect(setScheme).toHaveBeenLastCalledWith('light')
  expect(screen.getByText(/^Не удалось запомнить тему/)).toBeOnTheScreen()
  phone.full = false
  await tap('theme-system')
  expect(screen.queryByText(/^Не удалось запомнить тему/)).toBeNull()
})

test('the name of a guest stays on the phone, and an empty one takes it away', async () => {
  await openSettings()
  await press('Профиль: Гость')
  expect(screen.getByTestId('profile-note')).toHaveTextContent('Хранится только на этом телефоне')
  expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  await type('  Анна ')
  await press('Сохранить')
  expect(screen.getByRole('button', { name: 'Профиль: Анна' })).toBeOnTheScreen()
  await tap('settings-profile')
  await type('')
  await press('Сохранить')
  expect(screen.getByRole('button', { name: 'Профиль: Гость' })).toBeOnTheScreen()
})

test('a name longer than fits is not taken, and one that is not written stays', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openSettings()
  await tap('settings-profile')
  const longest = '🙂'.repeat(48)
  await type(longest)
  expect(screen.getByTestId('profile-name')).toHaveDisplayValue(longest)
  await type('я' + longest)
  expect(screen.getByTestId('profile-name')).toHaveDisplayValue(longest)
  await type('Анна')
  device.failWrites = true
  await press('Сохранить')
  expect(await screen.findByText('Не удалось сохранить имя. Повторите попытку.')).toBeOnTheScreen()
  // «←» keeps what is typed while the settings are open.
  await tap('page-back')
  await press('Профиль: Гость, Имя не сохранено')
  expect(screen.getByTestId('profile-name')).toHaveDisplayValue('Анна')
  device.failWrites = false
  // So does leaving the space: it is saved first.
  expect(await act(() => saveUnsavedInput())).toBeNull()
  expect(device.names.get('guest')).toBe('Анна')
})

test('the general settings of the pomodoro open here as well', async () => {
  await openSettings()
  await press('Параметры помодоро: 4 × 25 мин')
  await act(() => fireEvent.changeText(screen.getByTestId('plan-work'), '50'))
  await tap('save-plan')
  expect(screen.getByRole('button', { name: 'Параметры помодоро: 4 × 50 мин' })).toBeOnTheScreen()
})

test('the account signs in and out on its own page', async () => {
  await openSettings()
  await press('Войти: Гость')
  expect(router.push).toHaveBeenLastCalledWith('/account')
  await act(async () =>
    runInAction(() => {
      accountStore.account = {
        id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0',
        email: 'a@example.test',
      }
    }),
  )
  await publish()
  // Another space opens its module.
  expect(title('Настройки')).toBeNull()
  await tap('nav-more')
  await tap('nav-settings')
  expect(screen.getByRole('button', { name: 'Профиль: a@example.test' })).toBeOnTheScreen()
  await tap('settings-profile')
  expect(screen.getByTestId('profile-name').props.placeholder).toBe('a@example.test')
  await tap('page-back')
  await press('a@example.test')
  expect(router.push).toHaveBeenLastCalledWith('/account')
  await press('Выйти')
  // The address carries nothing: a link from elsewhere signs nobody out.
  expect(router.push).toHaveBeenLastCalledWith('/account')
  expect(accountStore.takeSignOutAsked()).toBe(true)
  expect(accountStore.takeSignOutAsked()).toBe(false)
})

test('a name written slowly does not bring closed settings back', async () => {
  await openSettings()
  await tap('settings-profile')
  await type('Анна')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Сохранить')
  await tap('nav-focus')
  await act(async () => written())
  expect(device.names.get('guest')).toBe('Анна')
  expect(title('Настройки')).toBeNull()
  expect(screen.getByTestId('focus-dial')).toBeOnTheScreen()
})

test('a name written slowly is sent once, and leaves no page opened anew', async () => {
  await openSettings()
  await tap('settings-profile')
  await type('Анна')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Сохранить')
  // Another page does not forget that it is being saved.
  await tap('page-back')
  await tap('settings-profile')
  expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  await tap('nav-focus')
  await tap('nav-more')
  await tap('nav-settings')
  await tap('settings-profile')
  // What was typed went with the settings that were closed.
  expect(screen.getByTestId('profile-name')).toHaveDisplayValue('')
  await act(async () => written())
  expect(title('Профиль')).toBeOnTheScreen()
  expect(screen.getByTestId('profile-name')).toHaveDisplayValue('Анна')
})

test('a name another device changed meanwhile does not take what is typed away', async () => {
  await openSettings()
  await tap('settings-profile')
  await type('Анна')
  device.names.set('guest', 'Аня')
  await publish()
  expect(screen.getByTestId('profile-name')).toHaveDisplayValue('Анна')
  await tap('page-back')
  // The settings tell the name the space has.
  await press('Профиль: Аня, Имя не сохранено')
  await press('Сохранить')
  expect(device.names.get('guest')).toBe('Анна')
})

test('a name that cannot be read is told', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openSettings()
  await act(async () => device.spaces.at(-1)!.fail())
  expect(
    screen.getByRole('button', { name: 'Профиль: Гость, Не удалось прочитать имя профиля' }),
  ).toBeOnTheScreen()
})
