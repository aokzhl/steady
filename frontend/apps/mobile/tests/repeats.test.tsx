import { act, fireEvent, screen } from '@testing-library/react-native'
import { AccessibilityInfo, Alert } from 'react-native'
import { accountStore } from '@/modules/account'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, restartApp, showList, stopApp } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
jest.mock('@react-native-async-storage/async-storage', () => ({
  getAllKeys: async () => [],
  multiRemove: async () => {},
}))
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

/** Tuesday. */
const today = '2026-12-22'
const taskId = '6f0f4f0e-2d6c-4c0e-9b57-0d6a2f6b3a11'
const daily = [{ from: '2026-12-01', repeat: { kind: 'daily' as const }, time: null }]
const weekdays = [{ from: '2026-12-01', repeat: { kind: 'weekdays' as const }, time: 540 }]

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

const isOpen = (name: string) => screen.queryByRole('header', { name }) !== null
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const weekDay = (name: string) => screen.getByRole('checkbox', { name })
const toggle = (name: string) => act(() => fireEvent.press(weekDay(name)))
/** The rows of the list by their accessible names. */
const rows = () => screen.queryAllByTestId('task-title').map((row) => row.props.accessibilityLabel)
const choose = (kind: string) =>
  act(() => fireEvent.press(screen.getByRole('radio', { name: kind })))
const mark = (name: string | RegExp) =>
  act(() => fireEvent.press(screen.getByRole('checkbox', { name })))
/** The next row is under another finger. */
const later = () => act(() => jest.advanceTimersByTime(600))

async function openRepeat(chip: string) {
  await press(chip)
  await press(/^Повтор, /)
}

test('a task of today repeats by days of the week, each day with its own mark', async () => {
  await openLists([{ title: 'Прогулка', scheduledOn: today }])
  await press('Прогулка, Сегодня')
  await openRepeat('Сегодня')
  expect(isOpen('Повторение')).toBe(true)
  await press('Правило повторения: Не повторять')
  expect(screen.getAllByRole('radio').map((each) => each.props.accessibilityLabel)).toEqual([
    'Не повторять',
    'Каждый день',
    'По будням',
    'По дням недели',
    'Раз в неделю',
  ])
  expect(screen.getByRole('radio', { name: 'Не повторять' })).toBeChecked()
  await choose('По дням недели')
  // It begins with the day of the week of the date; the last chosen one stays.
  expect(weekDay('вторник')).toBeChecked()
  expect(weekDay('понедельник')).not.toBeChecked()
  await toggle('вторник')
  expect(weekDay('вторник')).toBeChecked()
  await toggle('среда')
  expect(button('среда, 30 декабря 2026 г., день повтора')).toBeVisible()
  expect(button('четверг, 31 декабря 2026 г.')).toBeVisible()
  await toggle('вторник')
  await toggle('вторник')
  await press('Готово')

  expect(isOpen('Детали задачи')).toBe(true)
  expect(button('Сегодня, По дням недели')).toBeVisible()
  expect(screen.getByTestId('series-place')).toHaveTextContent('· Сегодня')
  await press('Назад')
  expect(rows()).toEqual(['Прогулка, Сегодня, По дням недели'])
  await mark('Прогулка')
  await restartApp()
  await showList(/^Завтра/)
  expect(rows()).toEqual(['Прогулка, Завтра, По дням недели'])
  expect(screen.getByRole('checkbox', { name: 'Прогулка' })).not.toBeChecked()
  await showList(/^Все задачи/)
  expect(rows()).toEqual(['Прогулка, Завтра, По дням недели'])
  await showList(/^Выполненные/)
  expect(rows()).toEqual(['Прогулка, Выполнено сегодня, 10:00, По дням недели'])
})

test('the kinds of repeat turn into each other and can be taken away before «Готово»', async () => {
  await openLists([{ title: 'Прогулка' }])
  await showList(/^Входящие/)
  await press('Прогулка')
  await openRepeat('Без даты')
  await press('Правило повторения: Не повторять')
  await choose('По будням')
  // Without a date the series begins today.
  expect(screen.getByLabelText('Дата вручную')).toHaveDisplayValue('22.12.2026')
  await press('Правило повторения: По будням')
  await choose('По дням недели')
  expect(weekDay('пятница')).toBeChecked()
  expect(weekDay('суббота')).not.toBeChecked()
  await press('Правило повторения: По дням недели')
  await choose('Не повторять')
  expect(screen.queryByRole('checkbox', { name: 'пятница' })).toBeNull()
  expect(button('Повтор, не повторять')).toBeVisible()
  // «Время» takes the place of «Повторение».
  await press('Время, не задано')
  expect(isOpen('Повторение')).toBe(false)
  await press('Отмена')
  expect(device.schedules).toEqual([])
})

test('an overdue task that repeats leaves no debt, and its details go on with today', async () => {
  await openLists([{ title: 'Прогулка', scheduledOn: '2026-12-18' }])
  await press('Прогулка, 18 дек.')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название задачи'), 'Прогулка с'))
  await openRepeat('18 дек.')
  await press('Правило повторения: Не повторять')
  await choose('Каждый день')
  await press('Готово')
  expect(button('Сегодня, Каждый день')).toBeVisible()
  expect(screen.getByTestId('series-place')).toHaveTextContent('· Сегодня')
  await press('Выполнить')
  await press('Назад')
  expect(rows()).toEqual(['Прогулка с, Сегодня, Каждый день'])
  expect(screen.getByRole('checkbox', { name: /^Прогулка с/ })).toBeChecked()
  expect(screen.queryByText('Просроченные')).toBeNull()
})

test('the row of the next day is no target of a second quick tap', async () => {
  await openLists([{ title: 'Прогулка', taskId, rule: daily }])
  await showList(/^Все задачи/)
  await mark('Прогулка')
  expect(rows()).toEqual(['Прогулка, Завтра, Каждый день'])
  await mark('Прогулка')
  expect(rows()).toEqual(['Прогулка, Завтра, Каждый день'])
  await later()
  await mark('Прогулка')
  expect(rows()).toEqual(['Прогулка, 24 дек., Каждый день'])
})

const step = (title: string, index: number) => ({
  title,
  parentId: taskId,
  taskId: '7a1c9d52-0f3b-4c86-8a57-00000000000' + index,
})
/** The checkboxes of the subtasks in the list, with a mark at the done ones. */
const steps = () =>
  ['Вода', 'Плед'].map((name) => {
    const { checked } = screen.getByRole('checkbox', { name: new RegExp('^' + name) }).props
      .accessibilityState as { checked: boolean }
    return name + (checked ? ' ✓' : '')
  })

test('each day of a repeating task has its own marks of the subtasks', async () => {
  await openLists([{ title: 'Прогулка', taskId, rule: daily }, step('Вода', 1), step('Плед', 2)])
  expect(rows()).toEqual(['Прогулка, Сегодня, Каждый день, Подзадачи: выполнено 0 из 2'])
  await press('Подзадачи: Прогулка')
  await mark('Вода')
  expect(steps()).toEqual(['Вода ✓', 'Плед'])
  expect(rows()).toEqual(['Прогулка, Сегодня, Каждый день, Подзадачи: выполнено 1 из 2'])

  // The mark of yesterday is not the one of today, and the subtasks stay open under their task.
  await act(() => jest.setSystemTime(new Date(2026, 11, 23, 10, 0)))
  await restartApp()
  expect(rows()).toEqual(['Прогулка, Сегодня, Каждый день, Подзадачи: выполнено 0 из 2'])
  expect(steps()).toEqual(['Вода', 'Плед'])
  await press(/Прогулка › Плед$/)
  expect(isOpen('Детали задачи')).toBe(true)
  expect(screen.getByText('Сегодня · Каждый день')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Пропустить' })).toBeNull()
  await press('Выполнить')
  await press('Назад')
  expect(steps()).toEqual(['Вода', 'Плед ✓'])
})

test('a subtask added in the details is of today and the next days, not of a done one', async () => {
  const note = 'Новая подзадача появится у текущего открытого выполнения и следующих.'
  await openLists([{ title: 'Прогулка', taskId, rule: daily }])
  await press('Прогулка, Сегодня, Каждый день')
  expect(screen.queryByText(note)).toBeNull()
  const add = async (title: string) => {
    await act(() => fireEvent.changeText(screen.getByLabelText('Новая подзадача'), title))
    await act(() => fireEvent(screen.getByLabelText('Новая подзадача'), 'submitEditing'))
  }
  await add('Вода')
  expect(screen.getByTestId('subtask-progress')).toHaveTextContent('0/1')
  await later()
  await press('Выполнить')
  expect(screen.getByText(note)).toBeVisible()
  await act(() => jest.advanceTimersByTime(1000))
  await add('Плед')
  expect(screen.getByTestId('subtask-progress')).toHaveTextContent('0/1')
  await press('Назад')
  await showList(/^Завтра/)
  expect(rows()).toEqual(['Прогулка, Завтра, Каждый день, Подзадачи: выполнено 0 из 2'])
})

test('a task with subtasks repeats, and their marks stay with its first day', async () => {
  await openLists([
    { title: 'Прогулка', taskId, scheduledOn: today },
    { ...step('Вода', 1), completed: true },
    step('Плед', 2),
  ])
  await press(/^Прогулка, Сегодня/)
  await openRepeat('Сегодня')
  await press('Правило повторения: Не повторять')
  await choose('Каждый день')
  await press('Готово')
  expect(screen.getByTestId('subtask-progress')).toHaveTextContent('1/2')
  await press('Назад')
  expect(rows()).toEqual(['Прогулка, Сегодня, Каждый день, Подзадачи: выполнено 1 из 2'])
  await showList(/^Завтра/)
  expect(rows()).toEqual(['Прогулка, Завтра, Каждый день, Подзадачи: выполнено 0 из 2'])
})

test('a failure of the repeat is told in «Расписание», which keeps what was chosen', async () => {
  await openLists([{ title: 'Прогулка', scheduledOn: today }])
  await press('Прогулка, Сегодня')
  await openRepeat('Сегодня')
  await press('Правило повторения: Не повторять')
  await choose('Каждый день')
  device.failWrites = true
  await press('Готово')
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Не удалось сохранить задачу. Повторите попытку.',
  )
  device.failWrites = false
  await press('Готово')
  expect(isOpen('Расписание')).toBe(false)
  expect(button('Сегодня, Каждый день')).toBeVisible()
})

test('the full form keeps the repeat in the draft and creates the series', async () => {
  await openLists()
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Прогулка'))
  await press('Подробнее')
  await openRepeat('Сегодня')
  await press('Правило повторения: Не повторять')
  await choose('По будням')
  await press('Готово')
  expect(button('Сегодня, По будням')).toBeVisible()
  await press('Назад')
  await restartApp()
  await press('Новая задача')
  await press('Продолжить черновик')
  await press('Сегодня, По будням')
  await press('Повтор, по будням')
  expect(button('Правило повторения: По будням')).toBeVisible()
  await press('Отмена')
  await press('Создать задачу')
  expect(isOpen('Детали задачи')).toBe(true)
  await press('Назад')
  expect(rows()).toEqual(['Прогулка, Сегодня, По будням'])
  await showList(/^Следующие 7 дней/)
  expect(rows()).toEqual(['Прогулка, Сегодня, По будням'])
})

test('a draft with subtasks, also one being typed, repeats with them', async () => {
  await openLists()
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Переезд'))
  await press('Подробнее')
  await act(() => fireEvent.changeText(screen.getByLabelText('Новая подзадача'), 'Коробки'))
  await openRepeat('Сегодня')
  await press('Правило повторения: Не повторять')
  await choose('Каждый день')
  await press('Готово')
  expect(screen.getByLabelText('Новая подзадача')).toBeVisible()
  await press('Создать задачу')
  await press('Назад')
  expect(rows()).toEqual(['Переезд, Сегодня, Каждый день, Подзадачи: выполнено 0 из 1'])
  await showList(/^Завтра/)
  expect(rows()).toEqual(['Переезд, Завтра, Каждый день, Подзадачи: выполнено 0 из 1'])
})

test('«Расписание» of a day of a series moves this day alone, which «Отменить» undoes', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
  await openLists([{ title: 'Прогулка', taskId, rule: weekdays }])
  await press('Прогулка, Сегодня, 09:00, По будням')
  await press('Сегодня · 09:00, По будням')
  expect(screen.queryByRole('button', { name: 'Убрать дату' })).toBeNull()
  expect(screen.getByText('Повтор и время изменятся с 22 дек.')).toBeVisible()
  expect(button('пятница, 25 декабря 2026 г., день повтора')).toBeVisible()
  expect(screen.getByText('Новый день перенесёт только это выполнение')).toBeVisible()
  await press('Завтра')
  expect(screen.getByText('Перенесёт только это выполнение')).toBeVisible()
  expect(announce).toHaveBeenCalledWith('Перенесёт только это выполнение', { queue: true })
  await press('Готово')
  expect(screen.getByText('Перенесено')).toBeVisible()
  // The details stay with the moved day and tell which one it is.
  expect(button('Завтра · 09:00, По будням')).toBeVisible()
  expect(screen.getByTestId('series-place')).toHaveTextContent('· Сегодня')
  await press('Назад')
  expect(rows()).toEqual([])

  await showList(/^Завтра/)
  // The day has two now, each with its own mark.
  expect(rows()).toEqual(Array(2).fill('Прогулка, Завтра, 09:00, По будням'))
  await act(() => fireEvent.press(screen.getAllByRole('checkbox')[0]!))
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(1)
  await press('Отменить')
  expect(screen.queryByText('Перенесено')).toBeNull()
  expect(rows()).toHaveLength(1)
  await showList(/^Сегодня/)
  expect(rows()).toEqual(['Прогулка, Сегодня, 09:00, По будням'])
})

test('a day of a task another device made repeat meanwhile still moves alone', async () => {
  await openLists([{ title: 'Прогулка', taskId, scheduledOn: today }])
  await press('Прогулка, Сегодня')
  await openRepeat('Сегодня')
  await act(() => {
    const [task] = device.files.get('guest')!
    const rule = [{ from: today, repeat: { kind: 'daily' as const }, time: 540 }]
    device.files.set('guest', [
      { ...task!, plannedTime: 540, series: { period: 'day', on: today, rule } },
      { ...task!, id: 'series', rule },
    ])
    device.spaces.at(-1)!.publish()
  })
  // The sheet tells what the task is now.
  expect(screen.getByLabelText('Повтор, каждый день')).toBeVisible()
  expect(screen.getByLabelText('Время, 09:00')).toBeVisible()
  await press('Завтра')
  await press('Готово')
  expect(isOpen('Расписание')).toBe(false)
  expect(screen.getByText('Перенесено')).toBeVisible()
  expect(button('Завтра · 09:00, Каждый день')).toBeVisible()
})

test('a repeat of a later version is not named, and its time needs that version', async () => {
  const rule = [{ from: today, repeat: null, time: null, unread: { from: today, kind: 'yearly' } }]
  await openLists([
    { title: 'Прогулка', taskId, rule },
    {
      title: 'Прогулка',
      taskId,
      completed: true,
      scheduledOn: today,
      series: { period: 'day', on: today, rule },
    },
  ])
  expect(rows()).toEqual(['Прогулка, Сегодня'])
  await press('Прогулка, Сегодня')
  await press('Сегодня')
  expect(button('Повтор')).toBeVisible()
  await press('Время, не задано')
  await press('09:00')
  await press('Готово')
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Этот повтор задан в новой версии Steady. Обновите приложение, чтобы изменить время.',
  )
})

test('another day typed for a day of a series is told too', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
  await openLists([{ title: 'Прогулка', taskId, rule: daily }])
  await press('Прогулка, Сегодня, Каждый день')
  await press('Сегодня, Каждый день')
  announce.mockClear()
  const field = screen.getByLabelText('Дата вручную')
  await act(() => fireEvent.changeText(field, '25.12.2026'))
  await act(() => fireEvent(field, 'blur'))
  expect(screen.getByText('Перенесёт только это выполнение')).toBeVisible()
  expect(announce.mock.calls).toEqual([['Перенесёт только это выполнение', { queue: true }]])
  // The day it had is no move.
  await press('Сегодня')
  expect(announce).toHaveBeenCalledTimes(1)
})

test('a day another device already moved there offers nothing to undo', async () => {
  await openLists([{ title: 'Прогулка', taskId, rule: daily }])
  await press('Прогулка, Сегодня, Каждый день')
  await press('Сегодня, Каждый день')
  await press('Завтра')
  await press('Готово')
  await act(() => jest.advanceTimersByTime(7000))
  await press('Завтра, Каждый день')
  await act(() => {
    const [series, moved] = device.files.get('guest')!
    device.files.set('guest', [series!, { ...moved!, scheduledOn: '2026-12-29' }])
    device.spaces.at(-1)!.publish()
  })
  await press('Через неделю')
  await press('Готово')
  expect(isOpen('Расписание')).toBe(false)
  expect(screen.queryByText('Перенесено')).toBeNull()
})

test('a move that cannot be undone tells why, again only if it may help', async () => {
  await openLists([{ title: 'Прогулка', taskId, rule: daily }])
  await press('Прогулка, Сегодня, Каждый день')
  await press('Сегодня, Каждый день')
  await press('Завтра')
  await press('Готово')
  device.failWrites = true
  await press('Отменить')
  expect(await screen.findByText('Не удалось отменить перенос.')).toBeVisible()
  device.failWrites = false
  // Another device moves the day on meanwhile.
  await act(() => {
    const [series, moved] = device.files.get('guest')!
    device.files.set('guest', [series!, { ...moved!, scheduledOn: '2026-12-25' }])
    device.spaces.at(-1)!.publish()
  })
  await press('Повторить')
  expect(await screen.findByText('День уже изменили после переноса.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull()
  expect(button('25 дек., Каждый день')).toBeVisible()
})

test('a day of a series with the same day changes nothing, and it cannot lose its date', async () => {
  await openLists([{ title: 'Прогулка', taskId, rule: daily }])
  await press('Прогулка, Сегодня, Каждый день')
  await press('Сегодня, Каждый день')
  await act(() => fireEvent.changeText(screen.getByLabelText('Дата вручную'), ''))
  await press('Готово')
  expect(screen.getByRole('alert')).toHaveTextContent(/^Не удалось разобрать дату/)
  await act(() => fireEvent.changeText(screen.getByLabelText('Дата вручную'), '22.12.2026'))
  await press('Готово')
  expect(isOpen('Расписание')).toBe(false)
  expect(screen.queryByText('Перенесено')).toBeNull()
  expect(device.schedules).toEqual([])
})
