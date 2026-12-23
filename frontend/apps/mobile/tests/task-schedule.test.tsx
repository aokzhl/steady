import { act, fireEvent, screen } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { accountStore } from '@/modules/account'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, restartApp, showList, stopApp, systemBack } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
jest.mock('@react-native-async-storage/async-storage', () => ({
  getAllKeys: async () => [],
  multiRemove: async () => {},
}))
// Nobody is signed in: the schedule of the guest follows the same rules as an account's.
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
/** The clipboard of the phone; null refuses to take a text. */
let mockClipboard: string | null = ''
jest.mock('expo-clipboard', () => ({
  setStringAsync: async (text: string) => {
    if (mockClipboard === null) throw new Error('No clipboard')
    mockClipboard = text
    return true
  },
}))

beforeEach(async () => {
  // Tuesday, 22 December 2026, in the time zone of the device.
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  device.reset()
  mockClipboard = ''
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

const stored = () => device.files.get('guest')!
const field = () => screen.getByLabelText('Дата вручную')
const typeDay = (text: string) => act(() => fireEvent.changeText(field(), text))
/** A day in «Расписание», which comes after the chip that may have the same name. */
const day = (name: string) => screen.getAllByRole('button', { name }).at(-1)!
const isOpen = (name: string) => screen.queryByRole('header', { name }) !== null
/** Opens the details of `row` and «Расписание» from its chip `chip`. */
async function openSchedule(row: string, chip: string) {
  await press(row)
  await press(chip)
  expect(isOpen('Расписание')).toBe(true)
}

test('a preset, the month and a typed day each choose the day, which «Готово» saves', async () => {
  await openLists([
    {
      title: 'Отчёт',
      scheduledOn: '2026-12-22',
      plannedTime: 540,
      completed: true,
      completedAt: '2026-12-22T04:00:00.000Z',
    },
  ])
  const before = stored()[0]!
  await openSchedule('Отчёт, Сегодня, 09:00', 'Сегодня · 09:00')
  expect(field()).toHaveDisplayValue('22.12.2026')
  expect(day('Сегодня')).toBeSelected()
  await press('Завтра')
  expect(day('Завтра')).toBeSelected()
  expect(field()).toHaveDisplayValue('23.12.2026')
  expect(day('среда, 23 декабря 2026 г.')).toBeSelected()
  await press('четверг, 24 декабря 2026 г.')
  expect(field()).toHaveDisplayValue('24.12.2026')
  // Nothing is applied until «Готово».
  expect(stored()).toEqual([before])
  await press('Готово')
  expect(isOpen('Расписание')).toBe(false)
  // The details stay open although Today does not list the task any more.
  expect(isOpen('Детали задачи')).toBe(true)
  expect(screen.getByRole('button', { name: '24 дек. · 09:00' })).toBeVisible()
  // The mark and its moment stay.
  expect(stored()).toEqual([{ ...before, scheduledOn: '2026-12-24' }])

  await press('24 дек. · 09:00')
  await typeDay('5.1')
  await act(() => fireEvent(field(), 'blur'))
  expect(screen.getByText('январь 2027')).toBeVisible()
  expect(day('вторник, 5 января 2027 г.')).toBeSelected()
  await press('Готово')
  await press('Назад')

  await restartApp()
  await showList(/^Выполненные/)
  await press(/^Отчёт/)
  expect(screen.getByRole('button', { name: '5 янв. 2027 · 09:00' })).toBeVisible()
  expect(stored()).toEqual([{ ...before, scheduledOn: '2027-01-05' }])
})

test('«Отмена» and the system back change nothing', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: '2026-12-22' }])
  await openSchedule('Отчёт, Сегодня', 'Сегодня')
  await press('Завтра')
  await press('Отмена')
  expect(isOpen('Расписание')).toBe(false)
  await press('Сегодня')
  expect(day('Сегодня')).toBeSelected()
  await press('Убрать дату')
  await systemBack('Расписание')
  expect(isOpen('Расписание')).toBe(false)
  expect(isOpen('Детали задачи')).toBe(true)
  // «Готово» without a change writes nothing either.
  await press('Сегодня')
  await press('Готово')
  expect(isOpen('Расписание')).toBe(false)
  expect(device.schedules).toEqual([])
})

test('«Убрать время» keeps the day, and «Убрать дату» takes both away', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: '2026-12-20', plannedTime: 540 }])
  await openSchedule('Отчёт, 20 дек., 09:00', '20 дек. · 09:00')
  await press('Время, 09:00')
  await press('Убрать время')
  await press('Готово')
  expect(stored()).toMatchObject([{ scheduledOn: '2026-12-20', plannedTime: null }])
  await press('Назад')
  // An open task of a past day stays overdue.
  expect(screen.getByText('Просроченные')).toBeVisible()

  await openSchedule('Отчёт, 20 дек.', '20 дек.')
  await press('Время, не задано')
  await press('18:00')
  await press('Убрать дату')
  expect(field()).toHaveDisplayValue('')
  expect(screen.getByRole('button', { name: 'Время, не задано' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Убрать дату' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Скопировать дату' })).toBeDisabled()
  await press('Готово')
  expect(screen.getByRole('button', { name: 'Без даты' })).toBeVisible()
  expect(stored()).toMatchObject([{ scheduledOn: null, plannedTime: null }])
  await press('Назад')
  expect(screen.queryByText('Отчёт')).toBeNull()
  await showList(/^Входящие/)
  expect(screen.getByRole('button', { name: 'Отчёт' })).toBeVisible()
})

test('a time chosen without a date takes today', async () => {
  await openLists([{ title: 'Отчёт' }])
  await showList(/^Входящие/)
  await openSchedule('Отчёт', 'Без даты')
  await press('Время, не задано')
  await press('13:00')
  expect(screen.getByRole('button', { name: '13:00' })).toBeSelected()
  expect(field()).toHaveDisplayValue('22.12.2026')
  await press('Готово')
  expect(stored()).toMatchObject([{ scheduledOn: '2026-12-22', plannedTime: 780 }])
})

test('a day that cannot be read is told and keeps «Расписание» open', async () => {
  await openLists([{ title: 'Отчёт' }])
  await showList(/^Входящие/)
  await openSchedule('Отчёт', 'Без даты')
  const problem = 'Не удалось разобрать дату. Пример: 24.12.2026'
  await typeDay('31.02.2027')
  await press('Готово')
  expect(screen.getByRole('alert', { name: problem })).toBeVisible()
  expect(isOpen('Расписание')).toBe(true)
  expect(field()).toHaveDisplayValue('31.02.2027')
  // A time chosen meanwhile waits for the day.
  await press('Время, не задано')
  await press('09:00')
  expect(field()).toHaveDisplayValue('31.02.2027')
  await press('Готово')
  expect(stored()).toMatchObject([{ scheduledOn: null, plannedTime: null }])
  await typeDay('28.02.2027')
  expect(screen.queryByRole('alert')).toBeNull()
  await press('Готово')
  expect(stored()).toMatchObject([{ scheduledOn: '2027-02-28', plannedTime: 540 }])
})

test('«Скопировать дату» copies the day as the field reads it back', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: '2026-12-22' }])
  await openSchedule('Отчёт, Сегодня', 'Сегодня')
  await typeDay('24.12')
  await press('Скопировать дату')
  expect(mockClipboard).toBe('2026-12-24')
  expect(screen.getByRole('button', { name: 'Дата скопирована' })).toBeVisible()
  await press('Завтра')
  expect(screen.getByRole('button', { name: 'Скопировать дату' })).toBeVisible()
  await typeDay(mockClipboard!)
  await press('Готово')
  expect(stored()).toMatchObject([{ scheduledOn: '2026-12-24' }])

  await press('24 дек.')
  mockClipboard = null
  await press('Скопировать дату')
  expect(screen.getByRole('alert', { name: 'Не удалось скопировать дату' })).toBeVisible()
})

test('the months turn without changing the day, and today is told by its name', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: '2026-12-31' }])
  await showList(/^Все задачи/)
  await openSchedule('Отчёт, 31 дек.', '31 дек.')
  expect(screen.getByText('декабрь 2026')).toBeVisible()
  expect(day('вторник, 22 декабря 2026 г., сегодня')).not.toBeSelected()
  await press('Следующий месяц')
  expect(screen.getByText('январь 2027')).toBeVisible()
  // The grid of January begins with the last days of December.
  expect(day('четверг, 31 декабря 2026 г.')).toBeSelected()
  await press('Предыдущий месяц')
  await press('Предыдущий месяц')
  expect(screen.getByText('ноябрь 2026')).toBeVisible()
  expect(field()).toHaveDisplayValue('31.12.2026')
  // A preset brings its month back.
  await act(() => fireEvent.press(day('Сегодня')))
  expect(screen.getByText('декабрь 2026')).toBeVisible()
})

test('a schedule is based on the revision «Расписание» was opened with', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: '2026-12-22' }])
  device.scheduleRevision = 4
  await openSchedule('Отчёт, Сегодня', 'Сегодня')
  await press('Завтра')
  // Another device moves the task while the user chooses.
  device.scheduleRevision = 5
  await act(() => {
    device.files.set('guest', [{ ...stored()[0]!, scheduledOn: '2026-12-25' }])
    device.spaces.at(-1)!.publish()
  })
  expect(day('Завтра')).toBeSelected()
  await press('Готово')
  expect(device.schedules).toEqual([
    { day: '2026-12-23', plannedTime: null, repeat: null, basedOn: { schedule: 4, recurrence: 1 } },
  ])
})

test.each([
  ['the same', '2026-12-22', 4],
  // Whatever Focus has now is newer than what the user saw.
  ['another', '2026-12-25', 1],
])('a revision read after «Расписание» was opened, with %s schedule', async (_, now, basedOn) => {
  await openLists([{ title: 'Отчёт', scheduledOn: '2026-12-22' }])
  device.scheduleRevision = 4
  device.holdDetails = true
  await openSchedule('Отчёт, Сегодня', 'Сегодня')
  await press('Завтра')
  await act(() => {
    device.holdDetails = false
    device.files.set('guest', [{ ...stored()[0]!, scheduledOn: now }])
    device.spaces.at(-1)!.publish()
  })
  await press('Готово')
  expect(device.schedules).toEqual([
    {
      day: '2026-12-23',
      plannedTime: null,
      repeat: null,
      basedOn: { schedule: basedOn, recurrence: 1 },
    },
  ])
})

test('«Расписание» of a task another device deletes does not come back with the task', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: '2026-12-22' }])
  await press('Отчёт, Сегодня')
  // A title that is not kept yet holds the details of the deleted task open.
  device.failWrites = true
  await act(() => fireEvent.changeText(screen.getByLabelText('Название задачи'), 'Отчёт за год'))
  await press('Сегодня')
  device.failWrites = false
  const becomes = (deletedAt: string | null) =>
    act(() => {
      device.files.set('guest', [{ ...stored()[0]!, deletedAt }])
      device.spaces.at(-1)!.publish()
    })
  await press('Завтра')
  await becomes('2026-12-22')
  expect(isOpen('Расписание')).toBe(false)
  await press('Восстановить')
  expect(isOpen('Детали задачи')).toBe(true)
  expect(isOpen('Расписание')).toBe(false)
})

test('the schedule of the full form is kept in the draft and given to the task', async () => {
  await openLists()
  await showList(/^Входящие/)
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Отчёт'))
  await press('Подробнее')
  await press('Без даты')
  await typeDay('2026-12-24')
  await press('Время, не задано')
  await press('18:00')
  await press('Готово')
  expect(screen.getByRole('button', { name: '24 дек. · 18:00' })).toBeVisible()
  await press('Назад')

  await restartApp()
  await press('Новая задача')
  await press('Продолжить черновик')
  await press('24 дек. · 18:00')
  await press('Через неделю')
  await press('Готово')
  await press('Создать задачу')
  expect(stored()).toMatchObject([{ title: 'Отчёт', scheduledOn: '2026-12-29', plannedTime: 1080 }])
})
