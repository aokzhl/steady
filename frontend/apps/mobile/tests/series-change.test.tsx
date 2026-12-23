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

/** Tuesday; its week is 21–27 December. */
const today = '2026-12-22'
const taskId = '6f0f4f0e-2d6c-4c0e-9b57-0d6a2f6b3a11'
const daily = [{ from: '2026-12-01', repeat: { kind: 'daily' as const }, time: null }]
const weekly = [{ from: '2026-12-01', repeat: { kind: 'weekly' as const }, time: null }]
const unchosen = 'Эта неделя · день не выбран'
const openWeek = `Итоги, ${unchosen}, Раз в неделю`
const weekNote = 'Недельное дело можно перенести только на день его недели (пн–вс)'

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
const rows = () => screen.queryAllByTestId('task-title').map((row) => row.props.accessibilityLabel)
const choose = (kind: string) =>
  act(() => fireEvent.press(screen.getByRole('radio', { name: kind })))
const field = () => screen.getByLabelText('Дата вручную')
const later = () => act(() => jest.advanceTimersByTime(600))
const announced = () =>
  jest
    .mocked(AccessibilityInfo.announceForAccessibilityWithOptions)
    .mock.calls.map(([text]) => text)
/** Forgets what was told before. */
const listen = () =>
  jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions').mockClear()

/** Another device changes the stored tasks. */
type Stored = Parameters<typeof device.files.set>[1]
const elsewhere = (change: (tasks: Stored) => Stored) =>
  act(() => {
    device.files.set('guest', change(device.files.get('guest')!))
    device.spaces.at(-1)!.publish()
  })

describe('a series changed from an occurrence', () => {
  async function openWalk() {
    await openLists([{ title: 'Прогулка', taskId, rule: daily }])
    await press('Прогулка, Сегодня, Каждый день')
    await press('Сегодня, Каждый день')
  }

  test('another repeat and time apply from this day on, which the note tells', async () => {
    listen()
    await openWalk()
    const note = 'Повтор и время изменятся с 22 дек.'
    expect(screen.getByText(note)).toHaveStyle({ fontWeight: '400' })
    await press('Время, не задано')
    await press('09:00')
    expect(screen.getByText(note)).toHaveStyle({ fontWeight: '600' })
    expect(announced()).toEqual([note])
    await press('Повтор, каждый день')
    await press('Правило повторения: Каждый день')
    await choose('По дням недели')
    await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'четверг' })))
    expect(button('понедельник, 21 декабря 2026 г., день повтора')).toBeVisible()
    expect(button('среда, 23 декабря 2026 г.')).toBeVisible()
    expect(button('четверг, 24 декабря 2026 г., день повтора')).toBeVisible()
    await press('Готово')
    expect(isOpen('Расписание')).toBe(false)
    // Nothing moved, so there is nothing to undo.
    expect(screen.queryByText('Перенесено')).toBeNull()
    expect(button('Сегодня · 09:00, По дням недели')).toBeVisible()
    await press('Назад')
    await showList(/^Завтра/)
    expect(rows()).toEqual([])
    await showList(/^Следующие 7 дней/)
    expect(rows()).toEqual(['Прогулка, Сегодня, 09:00, По дням недели'])
  })

  test('the details go on with the next day where the new rule leaves this one out', async () => {
    await openWalk()
    await press('Повтор, каждый день')
    await press('Правило повторения: Каждый день')
    await choose('По дням недели')
    await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'четверг' })))
    await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'вторник' })))
    await press('Готово')
    expect(isOpen('Детали задачи')).toBe(true)
    expect(button('24 дек., По дням недели')).toBeVisible()
  })

  test('«Не повторять» ends the series, and this day stays as a one-off task', async () => {
    listen()
    await openWalk()
    await press('Повтор, каждый день')
    await press('Правило повторения: Каждый день')
    await choose('Не повторять')
    const note = 'Серия закончится перед 22 дек., это выполнение станет разовым'
    expect(screen.getByText(note)).toBeVisible()
    expect(announced()).toEqual([note])
    await press('Готово')
    expect(button('Сегодня')).toBeVisible()
    expect(screen.queryByTestId('series-place')).toBeNull()
    expect(screen.getByLabelText('Новая подзадача')).toBeVisible()
    // As any other task it may lose its date now.
    await press('Сегодня')
    expect(screen.queryByTestId('series-note')).toBeNull()
    expect(button('Убрать дату')).toBeEnabled()
    await press('Отмена')
    await press('Назад')
    await restartApp()
    expect(rows()).toEqual(['Прогулка, Сегодня'])
    await showList(/^Завтра/)
    expect(rows()).toEqual([])
  })

  test('a day and a repeat chosen at once: the day moves alone, and «Отменить» returns it', async () => {
    await openWalk()
    await press('Завтра')
    await press('Повтор, каждый день')
    await press('Правило повторения: Каждый день')
    await choose('Не повторять')
    await press('Готово')
    expect(screen.getByText('Перенесено')).toBeVisible()
    expect(button('Завтра')).toBeVisible()
    await press('Отменить')
    expect(button('Сегодня')).toBeVisible()
  })

  test('«Отменить» goes on with the next day where the new repeat leaves the old one out', async () => {
    await openWalk()
    await press('Завтра')
    await press('Повтор, каждый день')
    await press('Правило повторения: Каждый день')
    await choose('По дням недели')
    // From the day of the week of the date, Wednesday, on to Thursday.
    await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'четверг' })))
    await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'среда' })))
    await press('Готово')
    expect(button('Завтра, По дням недели')).toBeVisible()
    await press('Отменить')
    expect(isOpen('Детали задачи')).toBe(true)
    expect(button('24 дек., По дням недели')).toBeVisible()
    expect(screen.getByTestId('series-place')).toHaveTextContent('· 24 дек.')
  })

  test('what the user left as it was follows another device, and what it shows can be changed', async () => {
    device.ruleRevision = 4
    await openWalk()
    device.ruleRevision = 5
    await elsewhere((tasks) =>
      tasks.map((task) => ({ ...task, rule: [{ ...daily[0]!, time: 540 }] })),
    )
    expect(button('Время, 09:00')).toBeVisible()
    await press('Время, 09:00')
    // The value «Расписание» was opened with is a choice too.
    await press('Убрать время')
    expect(button('Время, не задано')).toBeVisible()
    await press('Готово')
    expect(device.schedules).toMatchObject([{ plannedTime: null, repeat: { kind: 'daily' } }])
    expect(button('Сегодня, Каждый день')).toBeVisible()
  })

  test('two devices that chose another repeat are left to Focus', async () => {
    device.ruleRevision = 4
    await openWalk()
    await press('Повтор, каждый день')
    await press('Правило повторения: Каждый день')
    await choose('По будням')
    device.ruleRevision = 5
    await elsewhere((tasks) =>
      tasks.map((task) => ({ ...task, rule: [{ ...daily[0]!, repeat: { kind: 'weekly' } }] })),
    )
    await press('Готово')
    expect(device.schedules).toMatchObject([
      { repeat: { kind: 'weekdays' }, basedOn: { recurrence: 4 } },
    ])
  })

  test('the day chosen again is a choice another device does not change', async () => {
    await openWalk()
    await press('Завтра')
    await press('Готово')
    await press('Завтра, Каждый день')
    const moveTo = (scheduledOn: string) =>
      elsewhere(([series, moved]) => [series!, { ...moved!, scheduledOn }])
    await moveTo('2026-12-25')
    expect(field()).toHaveDisplayValue('25.12.2026')
    await press('Сегодня')
    await press('пятница, 25 декабря 2026 г., день повтора')
    await moveTo('2026-12-29')
    expect(field()).toHaveDisplayValue('25.12.2026')
    await press('Готово')
    expect(button('25 дек., Каждый день')).toBeVisible()
  })

  test('a done day after the end of its series takes a repeat, and a time only with it', async () => {
    const rule = [...daily, { from: '2026-12-20', repeat: null, time: null, last: 'day' as const }]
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
    await press('Прогулка, Сегодня')
    await press('Сегодня')
    await press('Время, не задано')
    await press('09:00')
    await press('Готово')
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Серия закончилась раньше этого дня. Чтобы изменить время, выберите повтор.',
    )
    await press('Повтор, не повторять')
    await press('Правило повторения: Не повторять')
    await choose('Каждый день')
    await press('Готово')
    expect(button('Сегодня · 09:00, Каждый день')).toBeVisible()
  })

  test('a series another device ended meanwhile is a one-off task in the open sheet', async () => {
    await openWalk()
    await elsewhere((tasks) =>
      tasks.map((task) => ({
        ...task,
        rule: [...daily, { from: today, repeat: null, time: null, last: 'day' }],
      })),
    )
    expect(screen.queryByTestId('series-note')).toBeNull()
    expect(button('Повтор, не повторять')).toBeVisible()
    await press('Завтра')
    await press('Готово')
    expect(button('Завтра')).toBeVisible()
  })
})

describe('«Раз в неделю»', () => {
  async function openWeekDetails() {
    await openLists([{ title: 'Итоги', taskId, rule: weekly }])
    await press(openWeek)
  }

  test('a task of today becomes one of this week without a day', async () => {
    await openLists([{ title: 'Итоги', scheduledOn: today }])
    await press('Итоги, Сегодня')
    await press('Сегодня')
    await press('Повтор, не повторять')
    await press('Правило повторения: Не повторять')
    await choose('Раз в неделю')
    expect(
      screen.getByText('Одно дело на неделю пн–вс. День можно выбрать позже внутри недели.'),
    ).toBeVisible()
    await press('Готово')
    expect(button('Эта неделя, Раз в неделю')).toBeVisible()
    expect(screen.getByTestId('series-place')).toHaveTextContent('· ' + unchosen)
    await press('Назад')
    expect(rows()).toEqual([openWeek])
    await restartApp()
    expect(rows()).toEqual([openWeek])
    await showList(/^Завтра/)
    expect(rows()).toEqual([])
  })

  test('the full form tells the week and creates it without a day', async () => {
    await openLists()
    await press('Новая задача')
    await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Итоги'))
    await press('Подробнее')
    await press('Сегодня')
    await press('Повтор, не повторять')
    await press('Правило повторения: Не повторять')
    await choose('Раз в неделю')
    await press('Готово')
    expect(button('Эта неделя, Раз в неделю')).toBeVisible()
    await press('Создать задачу')
    await press('Назад')
    expect(rows()).toEqual([openWeek])
  })

  test('only a day of its week is taken, and another one tells why', async () => {
    listen()
    await openWeekDetails()
    await press('Эта неделя, Раз в неделю')
    expect(screen.queryByRole('button', { name: 'Убрать день' })).toBeNull()
    const told = 'День не выбран: дело видно в «Сегодня» всю неделю. Доступны дни 21–27 дек.'
    expect(screen.getByText(told)).toBeVisible()
    expect(button('Через неделю, вне недели дела')).toBeVisible()
    const outside = 'понедельник, 28 декабря 2026 г., вне недели дела'
    await press(outside)
    expect(screen.getAllByText(weekNote)).toHaveLength(1)
    expect(field()).toHaveDisplayValue('')
    await press(outside)
    expect(announced()).toEqual([weekNote, weekNote])
    // Typed, it is told under the field.
    await act(() => fireEvent.changeText(field(), '28.12.2026'))
    await press('Готово')
    expect(screen.getAllByText(weekNote)).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent(weekNote)
    expect(announced()).toHaveLength(3)
    await press('воскресенье, 27 декабря 2026 г.')
    expect(screen.getByText('День выбран внутри недели. Доступны дни 21–27 дек.')).toBeVisible()
    await press('Готово')
    expect(screen.getByText('Перенесено')).toBeVisible()
    expect(screen.getByTestId('series-place')).toHaveTextContent('· Эта неделя')
    await press('Назад')
    expect(rows()).toEqual([])
    await showList(/^Все задачи/)
    expect(rows()).toEqual(['Итоги, 27 дек., Раз в неделю'])
  })

  test('«Убрать день» returns the week to «Сегодня», and «Отменить» the day', async () => {
    await openWeekDetails()
    await press('Эта неделя, Раз в неделю')
    await press('Завтра')
    await press('Готово')
    await press('Завтра, Раз в неделю')
    await press('Убрать день')
    await press('Готово')
    expect(screen.getByText('День убран')).toBeVisible()
    expect(button('Эта неделя, Раз в неделю')).toBeVisible()
    await press('Отменить')
    expect(button('Завтра, Раз в неделю')).toBeVisible()
  })

  test('its time needs no day', async () => {
    await openWeekDetails()
    await press('Эта неделя, Раз в неделю')
    await press('Время, не задано')
    await press('18:00')
    expect(field()).toHaveDisplayValue('')
    await press('Готово')
    expect(button('Эта неделя · 18:00, Раз в неделю')).toBeVisible()
  })

  test('«Пропустить» is no completion, and «Вернуть» takes it back', async () => {
    listen()
    await openWeekDetails()
    await press('Пропустить')
    expect(screen.getByTestId('skipped')).toBeVisible()
    expect(announced()).toEqual(['Пропущено'])
    expect(screen.queryByRole('button', { name: /^Выполн/ })).toBeNull()
    // «Вернуть» is where «Пропустить» was: a second quick tap does nothing.
    await press('Вернуть пропущенную неделю')
    expect(screen.getByTestId('skipped')).toBeVisible()
    await press('Назад')
    expect(rows()).toEqual([`Итоги, ${unchosen}, пропущено, Раз в неделю`])
    expect(screen.getByLabelText('Итоги, пропущено')).toBeVisible()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Инструменты времени: Итоги' })).toBeNull()
    await showList(/^Выполненные/)
    expect(rows()).toEqual([])
    // The next week has one of its own.
    await showList(/^Все задачи/)
    expect(rows()).toEqual(['Итоги, Неделя 28 дек. – 3 янв. 2027 · день не выбран, Раз в неделю'])
    await showList(/^Сегодня/)
    await press('Вернуть: Итоги')
    expect(rows()).toEqual([openWeek])
    expect(screen.getByRole('checkbox', { name: 'Итоги' })).not.toBeChecked()
  })

  test('the details stay with a week skipped where the list goes on with the next one', async () => {
    await openLists([{ title: 'Итоги', taskId, rule: weekly }])
    await showList(/^Все задачи/)
    await press(openWeek)
    await press('Пропустить')
    expect(isOpen('Детали задачи')).toBe(true)
    await later()
    await press('Вернуть пропущенную неделю')
    expect(button('Пропустить')).toBeVisible()
    await press('Выполнить')
    expect(screen.queryByRole('button', { name: 'Пропустить' })).toBeNull()
  })

  test('the buttons of a week give up room and then icons to stay on one line', async () => {
    await openWeekDetails()
    const layout = (id: string, box: { x: number; width: number }) =>
      act(() =>
        fireEvent(screen.getByTestId(id), 'layout', {
          nativeEvent: { layout: { y: 0, height: 44, ...box } },
        }),
      )
    const row = () => screen.getByTestId('fitted-row')
    const icons = () => row().queryAll((each) => each.type === 'RNSVGSvgView').length
    expect(icons()).toBe(4)
    await layout('fitted-row-end', { x: 308, width: 44 })
    await layout('fitted-row', { x: 0, width: 288 })
    expect(row()).toHaveStyle({ gap: 4, flexWrap: 'nowrap' })
    expect(icons()).toBe(4)
    await layout('fitted-row-end', { x: 280, width: 44 })
    // ▶ and the deletion have nothing but their icons.
    expect(icons()).toBe(2)
    expect(row()).toHaveStyle({ flexWrap: 'wrap' })
    // A wider window has room for all of it again.
    await layout('fitted-row', { x: 0, width: 370 })
    expect(row()).toHaveStyle({ gap: 8 })
    expect(icons()).toBe(4)
  })

  test('a skip that cannot be written tells it, in the details and in the list', async () => {
    await openWeekDetails()
    device.failWrites = true
    await press('Пропустить')
    const failure = 'Не удалось изменить пропуск. Повторите попытку.'
    expect(await screen.findByRole('alert')).toHaveTextContent(failure)
    device.failWrites = false
    await press('Пропустить')
    expect(screen.getByTestId('skipped')).toBeVisible()
    await press('Назад')
    device.failWrites = true
    await press('Вернуть: Итоги')
    expect(await screen.findByRole('alert')).toHaveTextContent(failure)
  })

  test('a conflict of the mark keeps the local skip', async () => {
    const delivery = { state: 'conflict' as const, confirmed: true }
    await openLists([
      { title: 'Итоги', taskId, rule: weekly },
      {
        title: 'Итоги',
        taskId,
        skipped: true,
        series: { period: 'week', on: '2026-12-21', rule: weekly },
        delivery,
      },
    ])
    expect(button('Вернуть: Итоги')).toBeDisabled()
    await press(/^Итоги, Эта неделя/)
    expect(button('Вернуть пропущенную неделю')).toBeDisabled()
    expect(screen.getAllByText('Конфликт: на сервере задача выполнена').length).toBeGreaterThan(0)
  })

  test('a daily series becomes weekly from this day on', async () => {
    await openLists([{ title: 'Итоги', taskId, rule: daily }])
    await press('Итоги, Сегодня, Каждый день')
    await press('Сегодня, Каждый день')
    await press('Повтор, каждый день')
    await press('Правило повторения: Каждый день')
    await choose('Раз в неделю')
    await press('Готово')
    expect(button('Эта неделя, Раз в неделю')).toBeVisible()
    await press('Назад')
    expect(rows()).toEqual([openWeek])
  })
})
