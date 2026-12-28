import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { newDraft } from '@steady/task-sync/task-draft'
import { accountStore } from '@/modules/account'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, pressBack, restartApp, showList, stopApp, systemBack } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
// Nobody is signed in: the draft of the guest follows the same rules as an account's.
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

const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})

beforeEach(async () => {
  device.reset()
  alert.mockClear()
  await accountStore.restore()
})

afterEach(() => stopApp())

const today = () => new Date().toLocaleDateString('sv-SE')
const title = () => screen.getByLabelText('Название')
const typeTitle = (text: string) => act(() => fireEvent.changeText(title(), text))
const formIsOpen = () => screen.queryByRole('button', { name: 'Создать задачу' }) !== null
const draft = () => device.drafts.get('guest')
const stored = () => device.files.get('guest')!
/** Answers the system dialog on screen. */
const answer = (name: string) =>
  act(async () => alert.mock.lastCall![2]!.find(({ text }) => text === name)!.onPress?.())
async function choosePriority(from: string, to: string) {
  await press('Приоритет: ' + from)
  await act(() => fireEvent.press(screen.getByRole('radio', { name: to })))
}

test('«Подробнее» opens the full form with the typed title, which creates the task and opens it', async () => {
  await openLists()
  await press('Новая задача')
  await typeTitle('Позвонить в банк')
  await press('Подробнее')
  expect(title()).toHaveDisplayValue('Позвонить в банк')
  expect(screen.getByRole('button', { name: 'Сегодня' })).toBeVisible()
  await choosePriority('Без приоритета', 'Высокий')
  // Nothing is a task until «Создать задачу».
  expect(stored()).toEqual([])
  expect(draft()).toMatchObject({ title: 'Позвонить в банк', priority: 'high', day: today() })

  await press('Создать задачу')
  expect(formIsOpen()).toBe(false)
  expect(screen.getByRole('header', { name: 'Детали задачи' })).toBeVisible()
  expect(screen.getByLabelText('Название задачи')).toHaveDisplayValue('Позвонить в банк')
  expect(screen.getByRole('button', { name: 'Приоритет: Высокий' })).toBeVisible()
  expect(stored()).toEqual([
    expect.objectContaining({
      title: 'Позвонить в банк',
      priority: 'high',
      scheduledOn: today(),
      plannedTime: null,
    }),
  ])
  expect(draft()).toBeUndefined()

  // The next «＋» starts anew.
  await press('Назад')
  await press('Новая задача')
  expect(title()).toHaveDisplayValue('')
  expect(screen.getByRole('button', { name: 'Подробнее' })).toBeVisible()
})

test('a draft outlives closing the form and a restart, and «＋» offers to continue it', async () => {
  await openLists()
  await press('Новая задача')
  await typeTitle('Позвонить')
  await press('Подробнее')
  await typeTitle('Позвонить в банк')
  await choosePriority('Без приоритета', 'Низкий')
  await press('Сегодня')
  await press('Время, не задано')
  await press('09:00')
  await press('Готово')
  await systemBack('Новая задача')
  expect(formIsOpen()).toBe(false)
  expect(alert).not.toHaveBeenCalled()

  await restartApp()
  // The form does not open by itself.
  expect(screen.queryByRole('header', { name: 'Новая задача' })).toBeNull()
  // Neither the day of another list nor a title typed before replaces anything in the draft.
  await showList(/^Завтра/)
  await press('Новая задача')
  await typeTitle('Другое')
  expect(screen.queryByRole('button', { name: 'Подробнее' })).toBeNull()
  await press('Продолжить черновик')
  expect(title()).toHaveDisplayValue('Позвонить в банк')
  expect(screen.getByRole('button', { name: 'Приоритет: Низкий' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Сегодня · 09:00' })).toBeVisible()

  // Tomorrow does not list the task of today, so «Входящие» opens with its details.
  await press('Создать задачу')
  expect(screen.getByRole('header', { name: 'Детали задачи' })).toBeVisible()
  await press('Назад')
  expect(
    within(screen.getByLabelText('Входящие задачи')).getByRole('button', {
      name: 'Позвонить в банк, Сегодня, 09:00',
    }),
  ).toBeVisible()
  expect(stored()).toHaveLength(1)
})

test.each([
  [/^Сегодня/, 'Сегодня'],
  [/^Завтра/, 'Завтра'],
  [/^Входящие/, 'Без даты'],
  [/^Следующие 7 дней/, 'Без даты'],
])('the form opened in %s starts with «%s»', async (list, day) => {
  await openLists()
  await showList(list)
  await press('Новая задача')
  await press('Подробнее')
  expect(screen.getByRole('button', { name: day })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Создать задачу' })).toBeDisabled()
  // Nobody touched the form, so there is no draft to keep or to delete.
  expect(screen.getByRole('button', { name: 'Удалить черновик' })).toBeDisabled()
  await press('Назад')
  expect(draft()).toBeUndefined()
  await press('Новая задача')
  expect(screen.getByRole('button', { name: 'Подробнее' })).toBeVisible()
})

test('a draft emptied in a list of another day is gone', async () => {
  await openLists()
  await press('Новая задача')
  await typeTitle('Позвонить в банк')
  await press('Подробнее')
  await press('Назад')
  await showList(/^Входящие/)
  await press('Новая задача')
  await press('Продолжить черновик')
  await typeTitle('')
  // Its day alone, which is not the one of the list, makes no draft.
  expect(screen.getByRole('button', { name: 'Сегодня' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Удалить черновик' })).toBeDisabled()
  expect(draft()).toBeUndefined()
  await press('Назад')
  await press('Новая задача')
  await press('Подробнее')
  expect(screen.getByRole('button', { name: 'Без даты' })).toBeVisible()
})

test.each([
  ['«Назад»', () => press('Назад')],
  [
    '«Создать задачу»',
    async () => {
      await press('Создать задачу')
      // The created task opens its details.
      await press('Назад')
    },
  ],
  [
    '«Удалить черновик»',
    async () => {
      await press('Удалить черновик')
      await answer('Удалить')
    },
  ],
])('a title typed before «Продолжить черновик» is back in «＋» after %s', async (_, leave) => {
  await openLists()
  await press('Новая задача')
  await typeTitle('Черновик')
  await press('Подробнее')
  await press('Назад')

  await press('Новая задача')
  await typeTitle('Купить билеты')
  await press('Продолжить черновик')
  // The draft opens as it was left.
  expect(title()).toHaveDisplayValue('Черновик')
  expect(draft()).toMatchObject({ title: 'Черновик' })
  await leave()
  expect(formIsOpen()).toBe(false)

  await press('Новая задача')
  expect(formIsOpen()).toBe(false)
  expect(title()).toHaveDisplayValue('Купить билеты')
  await press('Готово')
  expect(stored()).toContainEqual(expect.objectContaining({ title: 'Купить билеты' }))
  // It is a task now, so the next «＋» starts anew.
  await press('Новая задача')
  expect(title()).toHaveDisplayValue('')
})

test('«Удалить черновик» asks first: «Оставить» keeps the values, «Удалить» closes the form', async () => {
  await openLists()
  await press('Новая задача')
  await typeTitle('Позвонить в банк')
  await press('Подробнее')
  await choosePriority('Без приоритета', 'Высокий')
  await press('Удалить черновик')
  expect(alert.mock.lastCall![0]).toBe('Удалить черновик?')
  await answer('Оставить')
  expect(title()).toHaveDisplayValue('Позвонить в банк')
  expect(draft()).toMatchObject({ title: 'Позвонить в банк', priority: 'high' })

  await press('Удалить черновик')
  await answer('Удалить')
  expect(formIsOpen()).toBe(false)
  expect(draft()).toBeUndefined()
  expect(stored()).toEqual([])
  await press('Новая задача')
  expect(screen.getByRole('button', { name: 'Подробнее' })).toBeVisible()
})

test('input that could not be saved stays, and closing the form asks what to do with it', async () => {
  await openLists()
  await press('Новая задача')
  await typeTitle('Позвонить')
  await press('Подробнее')
  device.failWrites = true
  await typeTitle('Позвонить в банк')
  expect(await screen.findByText('Не сохранено · Повторить')).toBeVisible()
  // A screen reader announces it, as the other errors.
  expect(screen.getByRole('alert', { name: 'Не сохранено · Повторить' })).toHaveProp(
    'accessibilityLiveRegion',
    'polite',
  )
  expect(title()).toHaveDisplayValue('Позвонить в банк')
  device.failWrites = false
  await press('Не сохранено. Повторить')
  expect(screen.queryByText('Не сохранено · Повторить')).toBeNull()
  expect(draft()).toMatchObject({ title: 'Позвонить в банк' })

  device.failWrites = true
  await typeTitle('Позвонить в страховую')
  await systemBack('Новая задача')
  expect(alert.mock.lastCall![0]).toBe('Черновик не сохранён')
  expect(formIsOpen()).toBe(true)
  await answer('Повторить')
  expect(alert).toHaveBeenCalledTimes(2)
  await answer('Не сохранять')
  expect(formIsOpen()).toBe(false)
  device.failWrites = false

  // The last saved input is still the draft.
  await press('Новая задача')
  await press('Продолжить черновик')
  expect(title()).toHaveDisplayValue('Позвонить в банк')
})

test('a task that could not be created keeps the draft, and the next try creates one task', async () => {
  await openLists()
  await press('Новая задача')
  await typeTitle('Позвонить в банк')
  await press('Подробнее')
  device.failWrites = true
  await press('Создать задачу')
  expect(await screen.findByText('Не удалось создать задачу. Повторите попытку.')).toBeVisible()
  expect(title()).toHaveDisplayValue('Позвонить в банк')
  expect(draft()).toMatchObject({ title: 'Позвонить в банк' })
  device.failWrites = false
  await typeTitle('Позвонить в страховую')
  await press('Создать задачу')
  expect(stored()).toEqual([expect.objectContaining({ title: 'Позвонить в страховую' })])
  expect(draft()).toBeUndefined()
})

test('a title that is too long is explained and stays in the draft', async () => {
  await openLists()
  await press('Новая задача')
  const long = 'я'.repeat(501)
  await typeTitle(long)
  const problem = 'Сократите название до 500 символов. Сейчас 501.'
  await press('Готово')
  expect(screen.getByRole('alert', { name: problem })).toBeVisible()
  await press('Подробнее')
  await press('Создать задачу')
  expect(screen.getByRole('alert', { name: problem })).toBeVisible()
  expect(stored()).toEqual([])
  expect(draft()).toMatchObject({ title: long })
  await typeTitle('я'.repeat(500))
  expect(screen.queryByRole('alert')).toBeNull()
  await press('Создать задачу')
  expect(stored()).toHaveLength(1)
})

test('a draft that cannot be read leaves the typed title in its row, and the next try opens it', async () => {
  await openLists()
  device.drafts.set('guest', { ...newDraft('today', today()), title: 'Черновик отчёта' })
  device.failDraft = true
  await press('Новая задача')
  await typeTitle('Позвонить в банк')
  await press('Подробнее')
  expect(screen.getByText('Не удалось открыть черновик. Повторите попытку.')).toBeVisible()
  expect(formIsOpen()).toBe(false)
  expect(title()).toHaveDisplayValue('Позвонить в банк')
  device.failDraft = false
  await press('Подробнее')
  expect(formIsOpen()).toBe(true)
  expect(title()).toHaveDisplayValue('Черновик отчёта')
  // The title typed before it waits for the next task.
  await press('Назад')
  await press('Новая задача')
  expect(title()).toHaveDisplayValue('Позвонить в банк')
})

test('a second press on «Черновик» while it is being read keeps the title typed before it', async () => {
  await openLists()
  device.drafts.set('guest', { ...newDraft('today', today()), title: 'Черновик отчёта' })
  await press('Новая задача')
  await typeTitle('Позвонить в банк')
  const open = screen.getByRole('button', { name: 'Продолжить черновик' })
  await act(async () => {
    fireEvent.press(open)
    fireEvent.press(open)
  })
  expect(title()).toHaveDisplayValue('Черновик отчёта')
  await press('Назад')
  await press('Новая задача')
  expect(title()).toHaveDisplayValue('Позвонить в банк')
})

test('a second press adds the task once, and its answer closes no sheet opened meanwhile', async () => {
  await openLists()
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Новая задача')
  await typeTitle('Врач')
  const add = screen.getByRole('button', { name: 'Готово' })
  await act(() => {
    fireEvent.press(add)
    fireEvent.press(add)
  })
  await pressBack()
  await press('Новая задача')
  await typeTitle('Аптека')
  await act(async () => written())
  expect(stored().map((task) => task.title)).toEqual(['Врач'])
  expect(title()).toHaveDisplayValue('Аптека')
})
