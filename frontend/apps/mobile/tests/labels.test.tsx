import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { accountStore } from '@/modules/account'
import { saveUnsavedInput } from '@/shared/lib/unsaved-input'
import { device, type fakeSpace } from './fake-task-space'
import {
  aLabel,
  aProject,
  openLists,
  press,
  restartApp,
  showList,
  stopApp,
  systemBack,
} from './task-page'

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

beforeEach(async () => {
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
})

const today = () => new Date().toLocaleDateString('sv-SE')
const stored = () => device.files.get('guest')!
const names = () => (device.labels.get('guest') ?? []).map(({ name }) => name)
/** The labels each task has, by their names. */
const given = () =>
  stored().map(({ labels = [] }) =>
    (device.labels.get('guest') ?? []).flatMap(({ id, name }) =>
      labels.some((label) => label.id === id) ? [name] : [],
    ),
  )
const type = (label: string, text: string) =>
  act(() => fireEvent.changeText(screen.getByLabelText(label), text))
/** «Готово» on the keyboard of a field. */
const submit = (label: string) =>
  act(async () => void fireEvent(screen.getByLabelText(label), 'submitEditing'))
const header = (name: string) => screen.queryByRole('header', { name })
const choose = (name: string) =>
  act(async () => void fireEvent.press(screen.getByRole('menuitem', { name })))
const option = (name: string) => screen.getByRole('checkbox', { name })
const toggle = (name: string) => act(async () => void fireEvent.press(option(name)))
const options = () =>
  within(screen.getByTestId('labels-sheet'))
    .queryAllByRole('checkbox')
    .map((row) => row.props.accessibilityLabel as string)
/** The user takes longer than the rows need to come to rest. */
const wait = () => jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)
const search = 'Найти или создать метку'
const name = 'Название метки'
/** What another device changed reaches this one. */
const otherDevice = (change: () => void) =>
  act(async () => {
    change()
    device.spaces.at(-1)!.publish()
  })

const design = aLabel('дизайн')
const urgent = aLabel('важное')
const studio = aProject('Студия')

test('the sheet of the details gives a task several labels and creates a new one', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design, urgent])
  await press('Макет, Сегодня')
  expect(header('Метки')).toBeVisible()
  await press('Добавить метку')
  expect(options()).toEqual(['дизайн', 'важное'])
  await toggle('дизайн')
  await toggle('важное')
  expect(given()).toEqual([['дизайн', 'важное']])
  expect(option('дизайн')).toBeChecked()

  // Only the labels with the typed text stay; a new name is offered under them.
  await type(search, 'важн')
  expect(options()).toEqual(['важное'])
  await press('Создать метку «важн»')
  expect(names()).toEqual(['дизайн', 'важное', 'важн'])
  expect(screen.getByLabelText(search)).toHaveDisplayValue('')
  expect(option('важн')).toBeChecked()

  wait()
  await toggle('важное')
  await press('Готово')
  expect(given()).toEqual([['дизайн', 'важн']])
  expect(screen.getByLabelText('Метка: важн')).toBeVisible()
  await press('Убрать метку дизайн')
  expect(given()).toEqual([['важн']])
  await press('Назад')
  expect(screen.getByRole('button', { name: 'Макет, Сегодня, Метка: важн' })).toBeVisible()
})

test('a name in another case offers the label that is there instead of a new one', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  await type(search, ' ДИЗАЙН ')
  expect(options()).toEqual(['дизайн'])
  expect(screen.queryByTestId('create-label')).toBeNull()
  await submit(search)
  expect(names()).toEqual(['дизайн'])
  expect(given()).toEqual([['дизайн']])
  await type(search, 'я'.repeat(101))
  expect(screen.getByText('Сократите название до 100 символов. Сейчас 101.')).toBeVisible()
  expect(screen.queryByTestId('create-label')).toBeNull()
})

test('«Готово» of the keyboard creates a label only when nothing else has the text', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  await type(search, 'диз')
  await submit(search)
  expect(names()).toEqual(['дизайн'])
  expect(given()).toEqual([[]])
  await type(search, 'чтение')
  await submit(search)
  expect(given()).toEqual([['чтение']])
})

test('a label that could not be created keeps its name for another try', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  expect(screen.getByText('Меток пока нет. Введите название первой.')).toBeVisible()
  await type(search, 'дизайн')
  device.failWrites = true
  await press('Создать метку «дизайн»')
  expect(await screen.findByText('Не удалось создать метку. Повторите попытку.')).toBeVisible()
  expect(screen.getByLabelText(search)).toHaveDisplayValue('дизайн')
  device.failWrites = false
  await press('Создать метку «дизайн»')
  expect(given()).toEqual([['дизайн']])
})

test('labels chosen before the first is written are all kept', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design, urgent])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await toggle('дизайн')
  await toggle('важное')
  await act(async () => written())
  expect([...given()[0]!].sort()).toEqual(['важное', 'дизайн'])
})

test('a second quick tap changes nothing that moved under the finger', async () => {
  const now = jest.spyOn(Date, 'now')
  await openLists(
    [{ title: 'Макет', scheduledOn: today(), labels: [design, urgent] }],
    [],
    [design, urgent],
  )
  await press(/^Макет/)
  now.mockReturnValue(10_000)
  await press('Убрать метку дизайн')
  now.mockReturnValue(10_300)
  await press('Убрать метку важное')
  expect(given()).toEqual([['важное']])

  now.mockReturnValue(20_000)
  await press('Добавить метку')
  await type(search, 'чтение')
  await press('Создать метку «чтение»')
  now.mockReturnValue(20_300)
  await toggle('важное')
  expect(given()).toEqual([['важное', 'чтение']])
  now.mockReturnValue(20_600)
  await toggle('важное')
  expect(given()).toEqual([['чтение']])
})

test('the list of a label shows the tasks of every project with it', async () => {
  await openLists(
    [
      { title: 'Макет', project: studio, labels: [design], scheduledOn: today() },
      { title: 'Идеи', labels: [design, urgent] },
      { title: 'Врач' },
    ],
    [studio],
    [design, urgent, aLabel('чтение')],
  )
  await showList('дизайн')
  expect(header('#дизайн')).toBeVisible()
  const list = within(screen.getByLabelText('Задачи с меткой «дизайн»'))
  expect(list.getByRole('button', { name: 'Макет, Сегодня, Студия, Метка: дизайн' })).toBeVisible()
  expect(list.getByRole('button', { name: 'Идеи, Метки: дизайн, важное' })).toBeVisible()
  expect(screen.queryByText('Врач')).toBeNull()
  await restartApp()
  expect(header('#дизайн')).toBeVisible()
  await press('Списки и проекты')
  expect(screen.getByRole('button', { name: 'дизайн' })).toBeSelected()
})

test('a row shows two labels and the number of the others, and its name tells all', async () => {
  const labels = [design, urgent, aLabel('чтение'), aLabel('дом')]
  await openLists([{ title: 'Макет', labels }], [], labels)
  await showList(/^Входящие/)
  const row = screen.getByRole('button', { name: 'Макет, Метки: дизайн, важное, чтение, дом' })
  expect(within(row).getByText('дизайн')).toBeVisible()
  expect(within(row).getByText('важное')).toBeVisible()
  expect(within(row).queryByText('чтение')).toBeNull()
  expect(within(row).getByText('+2')).toBeVisible()
})

test('«＋» gives the label of its list, which can be taken away before the task is added', async () => {
  await openLists([], [], [design, urgent])
  await showList('дизайн')
  await press('Новая задача')
  await type('Название', 'Макет')
  await press('Готово')
  expect(given()).toEqual([['дизайн']])
  expect(header('#дизайн')).toBeVisible()

  await press('Новая задача')
  await press('Убрать метку дизайн')
  await type('Название', 'Врач')
  await press('Готово')
  expect(given()).toEqual([['дизайн'], []])
  // Its list does not show the task, so «Входящие» opens.
  expect(header('Входящие')).toBeVisible()
})

test('the full form goes on with the labels of the sheet, and its draft keeps them', async () => {
  await openLists([], [], [design, urgent])
  await showList('дизайн')
  await press('Новая задача')
  await type('Название', 'Макет')
  await press('Подробнее')
  await press('Добавить метку')
  expect(option('дизайн')).toBeChecked()
  await toggle('важное')
  await press('Готово')
  await press('Убрать метку дизайн')
  expect(device.drafts.get('guest')).toMatchObject({ title: 'Макет', labels: ['важное'] })
  await press('Создать задачу')
  expect(given()).toEqual([['важное']])
})

test('a label taken away in the sheet of «＋» is not back in the full form', async () => {
  await openLists([], [], [design])
  await showList('дизайн')
  await press('Новая задача')
  await press('Убрать метку дизайн')
  await press('Подробнее')
  expect(screen.queryByLabelText('Убрать метку дизайн')).toBeNull()
})

test('text typed while a label is being created for the form is kept', async () => {
  await openLists()
  await press('Новая задача')
  await press('Подробнее')
  await press('Добавить метку')
  await type(search, 'дизайн')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Создать метку «дизайн»')
  await press('Готово')
  await type('Название', 'Макет')
  await act(async () => written())
  expect(screen.getByLabelText('Название')).toHaveDisplayValue('Макет')
  expect(device.drafts.get('guest')).toMatchObject({ title: 'Макет', labels: ['guest#label-1'] })
})

test('the details of a task that lost the label of its list stay open', async () => {
  await openLists([{ title: 'Макет', labels: [design] }], [], [design])
  await showList('дизайн')
  await press(/^Макет/)
  await press('Убрать метку дизайн')
  expect(header('Детали задачи')).toBeVisible()
  expect(screen.queryByLabelText('Убрать метку дизайн')).toBeNull()
  await press('Назад')
  expect(screen.getByText('Здесь пока пусто')).toBeVisible()
})

test('a label is renamed in its heading and in the drawer, also in the rows', async () => {
  await openLists([{ title: 'Макет', labels: [design] }], [], [design, urgent])
  await showList('дизайн')
  await press('Меню метки дизайн')
  await choose('Переименовать')
  expect(screen.getByLabelText(name)).toHaveDisplayValue('дизайн')
  await type(name, 'макеты')
  await submit(name)
  expect(header('#макеты')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Макет, Метка: макеты' })).toBeVisible()

  await press('Списки и проекты')
  const row = screen.getByRole('button', { name: 'важное' })
  expect(row.props.accessibilityActions).toEqual([{ name: 'menu', label: 'Меню метки важное' }])
  await act(() => fireEvent(row, 'longPress'))
  await choose('Переименовать')
  // The name of another label is refused whatever its case, and stays to be corrected.
  await type(name, 'МАКЕТЫ')
  await submit(name)
  expect(screen.getByText('Метка «макеты» уже есть.')).toBeVisible()
  await type(name, 'срочное')
  await systemBack('Списки и проекты')
  expect(screen.queryByLabelText(name)).toBeNull()
  expect(names()).toEqual(['макеты', 'важное'])
})

test('a name that is taken waits for its label and holds the next one until it is given up', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await openLists([], [], [design, urgent])
  await showList('важное')
  await press('Меню метки важное')
  await choose('Переименовать')
  await type(name, 'Дизайн')
  expect(await saveUnsavedInput()).toBe(
    'Название метки не сохранено. Если сменить аккаунт, оно пропадёт.',
  )
  await showList('дизайн')
  await press('Меню метки дизайн')
  await choose('Переименовать')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Название «Дизайн» не сохранено',
    'Метка «дизайн» уже есть.',
  ])
  await act(async () => alert.mock.lastCall![2]![1]!.onPress!())
  expect(screen.getByLabelText(name)).toHaveDisplayValue('дизайн')
})

test('a deleted label leaves its tasks and comes back to them with «Отменить»', async () => {
  await openLists(
    [{ title: 'Макет', labels: [design, urgent] }, { title: 'Врач' }],
    [],
    [design, urgent],
  )
  await showList('дизайн')
  await press('Меню метки дизайн')
  await choose('Удалить')
  expect(header('Все задачи')).toBeVisible()
  expect(names()).toEqual(['важное'])
  expect(given()).toEqual([['важное'], []])
  expect(within(screen.getByTestId('notice')).getByText('Метка удалена')).toBeVisible()
  await press('Отменить')
  expect(names()).toEqual(['важное', 'дизайн'])
  expect(given()[0]).toHaveLength(2)
  expect(given()[1]).toEqual([])
})

test('a label deleted in the drawer is told and brought back there', async () => {
  await openLists([{ title: 'Макет', labels: [design] }], [], [design])
  await press('Списки и проекты')
  await act(() => fireEvent(screen.getByRole('button', { name: 'дизайн' }), 'longPress'))
  await choose('Удалить')
  expect(header('Метки')).toBeNull()
  expect(screen.getAllByTestId('notice')).toHaveLength(1)
  await press('Отменить')
  expect(screen.getByRole('button', { name: 'дизайн' })).toBeVisible()
  expect(given()).toEqual([['дизайн']])
})

test('a label that could not be deleted tells so and stays', async () => {
  await openLists([], [], [design])
  await showList('дизайн')
  device.failWrites = true
  await press('Меню метки дизайн')
  await choose('Удалить')
  expect(await screen.findByText('Не удалось удалить метку. Повторите попытку.')).toBeVisible()
  expect(header('#дизайн')).toBeVisible()
})

test('a task that takes no changes shows its labels without a way to change them', async () => {
  const archived = aProject('Архив', { archived: true })
  await openLists(
    [
      { title: 'Лекция', project: archived, labels: [design], completed: true },
      { title: 'Отчёт', project: archived, completed: true },
    ],
    [archived],
    [design],
  )
  await showList(/^Выполненные/)
  await press(/^Лекция/)
  expect(header('Метки')).toBeVisible()
  expect(screen.getByLabelText('Метка: дизайн')).toBeVisible()
  expect(screen.queryByLabelText('Убрать метку дизайн')).toBeNull()
  expect(screen.queryByLabelText('Добавить метку')).toBeNull()
  await press('Назад')
  await press(/^Отчёт/)
  expect(header('Метки')).toBeNull()
})

test('a label from another device while the sheet is open undoes no choice', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design, urgent])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  await toggle('дизайн')
  await otherDevice(() =>
    device.files.set(
      'guest',
      stored().map((task) => ({ ...task, labels: [design, urgent] })),
    ),
  )
  expect(option('важное')).toBeChecked()
  await toggle('дизайн')
  expect(given()).toEqual([['важное']])
})

test('a name typed while another device deleted the label can still be read', async () => {
  await openLists([], [], [design, urgent])
  await showList('дизайн')
  await press('Меню метки дизайн')
  await choose('Переименовать')
  await type(name, 'макеты')
  await otherDevice(() => device.labels.set('guest', [urgent]))
  expect(header('Все задачи')).toBeVisible()
  expect(screen.getByText('Метка удалена на другом устройстве.')).toBeVisible()
  expect(screen.getByText('Не сохранено: макеты')).toBeVisible()
  // It holds no other name back.
  await press('Списки и проекты')
  await act(() => fireEvent(screen.getByRole('button', { name: 'важное' }), 'longPress'))
  await choose('Переименовать')
  expect(screen.getByLabelText(name)).toHaveDisplayValue('важное')
  await type(name, 'срочное')
  await otherDevice(() => device.labels.set('guest', []))
  expect(screen.getByText('Не сохранено: срочное')).toBeVisible()
  await press('Скрыть несохранённое название')
  expect(screen.queryByText(/^Не сохранено/)).toBeNull()
})

/** Another device takes `labels` away from the only task. */
const relabel = (labels: (typeof design)[]) =>
  device.files.set(
    'guest',
    stored().map((task) => ({ ...task, labels })),
  )

test('the sheet stays open with the typed name when another device takes the task off the list', async () => {
  await openLists([{ title: 'Макет', labels: [design] }], [], [design])
  await showList('дизайн')
  await press(/^Макет/)
  await press('Добавить метку')
  await type(search, 'важное')
  await otherDevice(() => relabel([]))
  expect(screen.getByLabelText(search)).toHaveDisplayValue('важное')
  await press('Создать метку «важное»')
  expect(given()).toEqual([['важное']])
  await press('Готово')
  expect(header('Детали задачи')).toBeVisible()
})

test('a name typed for a task another device deleted can still be read', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  await type(search, 'важное')
  await otherDevice(() =>
    device.files.set(
      'guest',
      stored().map((task) => ({ ...task, deletedAt: new Date().toISOString() })),
    ),
  )
  expect(screen.queryByTestId('labels-sheet')).toBeNull()
  expect(header('Детали задачи')).toBeVisible()
  expect(screen.getByText('Не сохранено: важное')).toBeVisible()
  expect(screen.getAllByText('Задача удалена на другом устройстве.')).not.toHaveLength(0)
})

test('two quick taps on a label give it and take it away', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design, urgent])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await toggle('дизайн')
  expect(option('дизайн')).toBeChecked()
  await toggle('важное')
  await toggle('дизайн')
  expect(option('дизайн')).not.toBeChecked()
  await act(async () => written())
  expect(given()).toEqual([['важное']])
  expect(option('дизайн')).not.toBeChecked()
  expect(option('важное')).toBeChecked()
  // What another device changes later shows, whatever was chosen here.
  await otherDevice(() => relabel([design]))
  expect(option('дизайн')).toBeChecked()
  expect(option('важное')).not.toBeChecked()
})

test('a choice that could not be written is taken back and told', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  device.failWrites = true
  await toggle('дизайн')
  expect(
    await screen.findByText('Не удалось изменить метки. Повторите попытку.', {
      includeHiddenElements: true,
    }),
  ).toBeOnTheScreen()
  expect(option('дизайн')).not.toBeChecked()
})

test('other labels are chosen while one is being created', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  await type(search, 'диз')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Создать метку «диз»')
  await toggle('дизайн')
  await act(async () => written())
  expect(given()).toEqual([['дизайн', 'диз']])
})

test('a label that could not be created after the sheet was closed keeps its name', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }], [], [design])
  await press('Макет, Сегодня')
  await press('Добавить метку')
  await type(search, 'важное')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Создать метку «важное»')
  await press('Готово')
  device.failWrites = true
  await act(async () => written())
  const failed = 'Не удалось создать метку. Повторите попытку.'
  expect(await screen.findByText(failed)).toBeVisible()
  expect(screen.getByText('Не сохранено: важное')).toBeVisible()

  device.failWrites = false
  await press('Добавить метку')
  expect(screen.getByLabelText(search)).toHaveDisplayValue('важное')
  // The failure is of the name that was tried.
  await type(search, 'важные')
  expect(screen.queryByText(failed)).toBeNull()
  await press('Создать метку «важные»')
  await press('Готово')
  expect(given()).toEqual([['важные']])
  expect(screen.queryByText(/^Не сохранено/)).toBeNull()
})

test('a new name shows in the details, the sheet and the rows', async () => {
  await openLists([{ title: 'Макет', labels: [design] }], [], [design])
  await showList(/^Входящие/)
  await press(/^Макет/)
  await otherDevice(() => device.labels.set('guest', [{ ...design, name: 'макеты' }]))
  expect(screen.getByLabelText('Метка: макеты')).toBeVisible()
  await press('Добавить метку')
  expect(options()).toEqual(['макеты'])
  await press('Готово')
  await press('Назад')
  expect(screen.getByRole('button', { name: 'Макет, Метка: макеты' })).toBeVisible()
})

test('a long name of a label gives way to a short one and stays in one line of the row', async () => {
  const long = aLabel('чтение и долгие разговоры о прекрасном')
  await openLists([{ title: 'Макет', labels: [design, long] }], [], [design, long])
  await showList(/^Входящие/)
  const row = within(screen.getByRole('button', { name: 'Макет, Метки: дизайн, ' + long.name }))
  expect(row.getByText(long.name)).toHaveProp('numberOfLines', 1)
  expect(row.getByText(long.name).parent).not.toHaveStyle({ flexShrink: 0 })
  expect(row.getByText('дизайн').parent).toHaveStyle({ flexShrink: 0 })
})

test('the old name does not come back between the writing of a new one and its listing', async () => {
  await openLists([], [], [design])
  await showList('дизайн')
  await press('Меню метки дизайн')
  await choose('Переименовать')
  await type(name, 'макеты')
  device.holdNames = true
  await submit(name)
  expect(names()).toEqual(['макеты'])
  expect(screen.getByLabelText(name)).toHaveDisplayValue('макеты')
  expect(header('#дизайн')).toBeNull()
  await otherDevice(() => {
    device.holdNames = false
  })
  expect(header('#макеты')).toBeVisible()
})
