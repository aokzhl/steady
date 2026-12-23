import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import { Alert, AppState, BackHandler, type AppStateStatus } from 'react-native'
import { accountStore } from '@/modules/account'
import { ProjectDot } from '@/modules/projects'
import { saveUnsavedInput } from '@/shared/lib/unsaved-input'
import { noteInput } from './fake-note-editor'
import { device, type fakeSpace } from './fake-task-space'
import { aProject, openLists, press, restartApp, showList, stopApp, systemBack } from './task-page'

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

/** Who follows the app going to the background and back. */
const appStateListeners = new Set<(state: AppStateStatus) => void>()

beforeEach(async () => {
  device.reset()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appStateListeners.add(listener as (state: AppStateStatus) => void)
    return {
      remove: () => appStateListeners.delete(listener as (state: AppStateStatus) => void),
    } as ReturnType<typeof AppState.addEventListener>
  })
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
})

const today = () => new Date().toLocaleDateString('sv-SE')
const stored = () => device.files.get('guest')!
const names = () => (device.projects.get('guest') ?? []).map(({ name }) => name)
const openDrawer = () => press('Списки и проекты')
const type = (label: string, text: string) =>
  act(() => fireEvent.changeText(screen.getByLabelText(label), text))
/** «Готово» on the keyboard of a field. */
const submit = (label: string) =>
  act(async () => void fireEvent(screen.getByLabelText(label), 'submitEditing'))
/** The user leaves a field that had the focus. */
const leave = (label: string) =>
  act(async () => {
    fireEvent(screen.getByLabelText(label), 'focus')
    fireEvent(screen.getByLabelText(label), 'blur')
  })
const appBecomes = (state: AppStateStatus) =>
  act(async () => [...appStateListeners].forEach((listener) => listener(state)))
const header = (name: string) => screen.queryByRole('header', { name })
const newName = 'Название нового проекта'

test('«Новый проект» creates a project by its name, which is there after a restart', async () => {
  await openLists()
  await openDrawer()
  await press('Новый проект')
  await type(newName, '  Ремонт ')
  await submit(newName)
  expect(names()).toEqual(['Ремонт'])
  expect(screen.queryByLabelText(newName)).toBeNull()
  // The list on screen stays; the project opens from the drawer.
  expect(screen.getByRole('button', { name: 'Ремонт' })).not.toBeSelected()
  await press('Ремонт')
  expect(header('Ремонт')).toBeVisible()
  expect(screen.getByText('Проект')).toBeVisible()
  expect(screen.getByText('Задач пока нет')).toBeVisible()

  await restartApp()
  expect(header('Ремонт')).toBeVisible()
  await openDrawer()
  expect(screen.getByRole('button', { name: 'Ремонт' })).toBeSelected()
})

test.each([
  ['', 'Введите название проекта.'],
  ['  ', 'Введите название проекта.'],
  ['я'.repeat(201), 'Сократите название до 200 символов. Сейчас 201.'],
])('the name %j creates no project and tells why', async (typed, problem) => {
  await openLists()
  await openDrawer()
  await press('Новый проект')
  await type(newName, typed)
  await submit(newName)
  expect(names()).toEqual([])
  expect(screen.getByText(problem)).toBeVisible()
  expect(screen.getByLabelText(newName)).toHaveDisplayValue(typed)
  await type(newName, 'Ремонт')
  expect(screen.queryByText(problem)).toBeNull()
  await submit(newName)
  expect(names()).toEqual(['Ремонт'])
})

test('leaving the field creates the project, and «Отмена», the back or no name do not', async () => {
  await openLists()
  await openDrawer()
  await press('Новый проект')
  await leave(newName)
  expect(screen.queryByLabelText(newName)).toBeNull()

  await press('Новый проект')
  await type(newName, 'Лишний')
  await press('Отмена')
  expect(screen.queryByLabelText(newName)).toBeNull()

  // The system back gives up the name first, and only the next one closes the drawer.
  await press('Новый проект')
  await type(newName, 'Лишний')
  await systemBack('Списки и проекты')
  expect(screen.queryByLabelText(newName)).toBeNull()
  expect(header('Списки и проекты')).toBeVisible()
  await systemBack('Списки и проекты')
  expect(header('Списки и проекты')).toBeNull()
  expect(names()).toEqual([])

  await openDrawer()
  await press('Новый проект')
  await type(newName, 'Ремонт')
  await press('Закрыть списки')
  await appBecomes('inactive')
  expect(names()).toEqual(['Ремонт'])
})

test('a keyboard slow to come does not close the field of a new project', async () => {
  await openLists()
  await openDrawer()
  jest.useFakeTimers()
  await press('Новый проект')
  // The field asks for the keyboard again, and all it caused is told only then.
  await act(async () => jest.runAllTimers())
  jest.useRealTimers()
  const tell = (event: string) =>
    act(async () => void fireEvent(screen.getByLabelText(newName), event))
  await tell('focus')
  await tell('blur')
  await tell('focus')
  await type(newName, 'Ремонт')
  await leave(newName)
  expect(names()).toEqual(['Ремонт'])
})

test('a name that the keyboard gives after the field was left is kept, or tells its problem', async () => {
  await openLists()
  await openDrawer()
  await press('Новый проект')
  await type(newName, 'я'.repeat(201))
  await leave(newName)
  expect(names()).toEqual([])
  await act(async () => void fireEvent.changeText(screen.getByLabelText(newName), 'я'.repeat(202)))
  expect(screen.getByRole('alert')).toBeVisible()
  await act(async () => void fireEvent.changeText(screen.getByLabelText(newName), 'Ремонт'))
  expect(names()).toEqual(['Ремонт'])
})

test('a name typed as the app goes to the background becomes a project', async () => {
  await openLists()
  await openDrawer()
  await press('Новый проект')
  await type(newName, 'Ремонт')
  await appBecomes('inactive')
  expect(names()).toEqual([])
  await appBecomes('background')
  expect(names()).toEqual(['Ремонт'])
})

test('a project that could not be written keeps its name for another try', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openLists()
  await openDrawer()
  await press('Новый проект')
  await type(newName, 'Ремонт')
  device.failWrites = true
  await submit(newName)
  const failed = 'Не удалось сохранить название. Повторите попытку.'
  expect(screen.getByText(failed)).toBeVisible()
  // The name waits for the next opening of the drawer.
  await press('Закрыть списки')
  await openDrawer()
  expect(screen.getByLabelText(newName)).toHaveDisplayValue('Ремонт')
  expect(screen.getByText(failed)).toBeVisible()
  device.failWrites = false
  await submit(newName)
  expect(names()).toEqual(['Ремонт'])
  expect(screen.queryByLabelText(newName)).toBeNull()
})

const studio = aProject('Студия', { color: 'studio' })
const personal = aProject('Личное', { color: 'personal' })

test('the drawer counts the open tasks of each project, and its list names the project once', async () => {
  await openLists(
    [
      { title: 'Макет', project: studio, scheduledOn: today(), priority: 'high' },
      { title: 'Отправлено', project: studio, scheduledOn: today(), completed: true },
      { title: 'Врач', project: personal },
      { title: 'Идеи' },
    ],
    [studio, personal],
  )
  await openDrawer()
  // The drawer comes before the group of the same name in the list it covers.
  const [item] = screen.getAllByRole('button', { name: 'Студия, открытых: 1' })
  await act(() => fireEvent.press(item!))
  expect(header('Списки и проекты')).toBeNull()
  expect(header('Студия')).toBeVisible()
  const list = within(screen.getByLabelText('Задачи проекта «Студия»'))
  expect(list.getAllByRole('checkbox')).toHaveLength(1)
  expect(list.getByRole('button', { name: 'Макет, Сегодня' })).toBeVisible()

  await showList(/^Все задачи/)
  const groups = screen
    .getAllByRole('button', { name: /, открытых: / })
    .map((group) => group.props.accessibilityLabel as string)
  expect(groups).toEqual(['Студия, открытых: 1', 'Личное, открытых: 1', 'Входящие, открытых: 1'])
  expect(screen.getByRole('button', { name: 'Макет, Сегодня' })).toBeVisible()
  await showList(/^Следующие 7 дней/)
  expect(screen.getByRole('button', { name: 'Макет, Сегодня, Студия' })).toBeVisible()
})

test('«＋» in a project gives the task its project, which the form can change', async () => {
  await openLists([], [studio, personal])
  await showList('Студия')
  await press('Новая задача')
  expect(screen.getByText('Студия · Без даты')).toBeVisible()
  await type('Название', 'Макет')
  await press('Готово')
  expect(stored()).toMatchObject([{ title: 'Макет', project: { id: 'Студия' } }])
  expect(screen.getByRole('button', { name: 'Макет' })).toBeVisible()

  await press('Новая задача')
  await type('Название', 'Врач')
  await press('Подробнее')
  await press('Проект: Студия')
  await act(() => fireEvent.press(screen.getByRole('radio', { name: 'Личное' })))
  expect(device.drafts.get('guest')).toMatchObject({ project: 'Личное' })
  await press('Создать задачу')
  // The list of the other project opens with the task in it.
  expect(stored()).toMatchObject([{}, { title: 'Врач', project: { id: 'Личное' } }])
  await press('Назад')
  expect(header('Личное')).toBeVisible()
})

test('a project another device archived takes no new task, and what is typed waits', async () => {
  await openLists([], [studio, personal])
  await showList('Студия')
  await press('Новая задача')
  await type('Название', 'Макет')
  await otherDevice(() => archive('Студия', true))
  expect(screen.getByText('Проект в архиве. Выберите другой.')).toBeVisible()
  await press('Готово')
  expect(stored()).toEqual([])
  await press('Подробнее')
  await press('Создать задачу')
  expect(stored()).toEqual([])
  expect(screen.getByLabelText('Название')).toHaveDisplayValue('Макет')
  await press('Проект: Студия · в архиве')
  expect(screen.queryByRole('radio', { name: /Студия/ })).toBeNull()
  await act(() => fireEvent.press(screen.getByRole('radio', { name: 'Входящие' })))
  await press('Создать задачу')
  expect(stored()).toMatchObject([{ title: 'Макет', project: null }])
})

test('the details move a task to another project and stay open', async () => {
  await openLists([{ title: 'Макет', project: studio }], [studio, personal])
  await showList(/^Студия/)
  await press('Макет')
  await press('Проект: Студия')
  expect(screen.getByRole('radio', { name: 'Студия' })).toBeChecked()
  await act(() => fireEvent.press(screen.getByRole('radio', { name: 'Личное' })))
  expect(stored()).toMatchObject([{ project: { id: 'Личное' } }])
  expect(header('Детали задачи')).toBeVisible()
  await press('Проект: Личное')
  await act(() => fireEvent.press(screen.getByRole('radio', { name: 'Входящие' })))
  await press('Назад')
  expect(screen.getByText('Здесь пока пусто')).toBeVisible()
  await showList(/^Входящие/)
  expect(screen.getByRole('button', { name: 'Макет' })).toBeVisible()
})

test('the list of a project that does not exist opens «Сегодня»', async () => {
  device.places.set('guest', { project: 'Нет такого' })
  await openLists()
  expect(header('Сегодня')).toBeVisible()
  expect(device.places.get('guest')).toBe('today')
})

/** What another device changed reaches this one. */
const otherDevice = (change: () => void) =>
  act(async () => {
    change()
    device.spaces.at(-1)!.publish()
  })
const change = (id: string, patch: Partial<typeof studio>) =>
  device.projects.set(
    'guest',
    device.projects
      .get('guest')!
      .map((project) => (project.id === id ? { ...project, ...patch } : project)),
  )
const archive = (id: string, archived: boolean) => change(id, { archived })
const choose = (name: string) =>
  act(async () => void fireEvent.press(screen.getByRole('menuitem', { name })))
const name = 'Название проекта'

test('«⋯» of its list renames a project in the heading', async () => {
  await openLists([{ title: 'Макет', project: studio, scheduledOn: today() }], [studio])
  await showList(/^Студия/)
  await press('Меню проекта Студия')
  await choose('Переименовать')
  expect(screen.getByLabelText(name)).toHaveDisplayValue('Студия')
  await type(name, ' Студия  дизайна')
  await submit(name)
  expect(device.projectRenames).toEqual([{ name: ' Студия  дизайна', basedOn: 1 }])
  expect(header('Студия  дизайна')).toBeVisible()
  expect(screen.queryByLabelText(name)).toBeNull()

  // «Отмена» leaves the name, and an empty one tells what is missing.
  await press('Меню проекта Студия  дизайна')
  await choose('Переименовать')
  await type(name, '')
  await submit(name)
  expect(screen.getByText('Введите название проекта.')).toBeVisible()
  await press('Отмена')
  expect(header('Студия  дизайна')).toBeVisible()
  expect(device.projectRenames).toHaveLength(1)
})

test('a long press or the action of a screen reader opens the menu of a project in the drawer', async () => {
  await openLists([], [studio, personal])
  await openDrawer()
  const row = () => screen.getByRole('button', { name: 'Личное' })
  await act(() => fireEvent(row(), 'longPress'))
  expect(screen.getByLabelText('Меню проекта Личное')).toBeOnTheScreen()
  await press('Закрыть меню')
  expect(row().props.accessibilityActions).toEqual([{ name: 'menu', label: 'Меню проекта Личное' }])
  await act(() => fireEvent(row(), 'accessibilityAction', { nativeEvent: { actionName: 'menu' } }))
  await choose('Переименовать')
  await type(name, 'Дом')
  await leave(name)
  expect(names()).toEqual(['Студия', 'Дом'])
  expect(screen.getByRole('button', { name: 'Дом' })).toBeVisible()
})

test('the colour of a project is chosen from the palette by its name', async () => {
  await openLists([], [studio])
  await showList('Студия')
  const periods = screen.getAllByRole('radio').length
  await press('Меню проекта Студия')
  await choose('Цвет')
  const color = (color: string) => screen.getByRole('radio', { name: color })
  expect(screen.getAllByRole('radio')).toHaveLength(periods + 8)
  expect(color('Синий')).toBeChecked()
  await act(async () => void fireEvent.press(color('Без цвета')))
  expect(device.projects.get('guest')).toMatchObject([{ color: null }])
  expect(screen.getAllByRole('radio')).toHaveLength(periods)
  await press('Меню проекта Студия')
  await choose('Цвет')
  expect(color('Без цвета')).toBeChecked()
})

test('an archived project leaves the lists and is read and restored in its own', async () => {
  await openLists(
    [
      { title: 'Лекция', project: studio, scheduledOn: today() },
      { title: 'Прочитано', project: studio, completed: true },
    ],
    [studio, personal],
  )
  await showList(/^Студия/)
  await press('Меню проекта Студия')
  await choose('В архив')
  // Its list stays open and can only be read.
  expect(screen.getByText('Проект · в архиве')).toBeVisible()
  expect(screen.getByText(/^Проект в архиве\. Задачи доступны только для просмотра/)).toBeVisible()
  expect(screen.queryByTestId('new-task')).toBeNull()
  expect(screen.queryByTestId('project-menu')).toBeNull()
  expect(screen.getByRole('checkbox', { name: 'Лекция' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: /^Инструменты времени/ })).toBeNull()

  await press('Лекция, Сегодня')
  expect(screen.queryByLabelText('Название задачи')).toBeNull()
  expect(screen.getByLabelText('Проект: Студия · в архиве')).toBeVisible()
  expect(screen.getByLabelText('Расписание: Сегодня')).toBeVisible()
  expect(screen.getByText('Восстановите проект, чтобы изменить задачу.')).toBeVisible()
  expect(screen.queryByTestId('complete-task')).toBeNull()
  expect(screen.queryByTestId('delete-task')).toBeNull()
  await press('Назад')

  await showList(/^Сегодня/)
  expect(screen.getByText('На сегодня задач нет')).toBeVisible()
  await showList(/^Выполненные/)
  expect(screen.getByRole('checkbox', { name: 'Прочитано, выполнено' })).toBeDisabled()
  expect(screen.getByRole('button', { name: /Студия · в архиве$/ })).toBeVisible()

  await restartApp()
  await openDrawer()
  expect(screen.queryByRole('button', { name: /^Студия/ })).toBeNull()
  const archive = () => screen.getByRole('button', { name: 'Архив проектов, проектов: 1' })
  expect(archive()).toBeCollapsed()
  await act(() => fireEvent.press(archive()))
  // Its tasks wait for nobody, so it has no count.
  expect(screen.getByRole('button', { name: 'Студия' })).toBeVisible()
  await press('Восстановить: Студия')
  expect(screen.queryByRole('button', { name: /^Архив проектов/ })).toBeNull()
  await press(/^Сегодня/)
  expect(screen.getByRole('checkbox', { name: 'Лекция' })).toBeEnabled()
})

test('a name typed while another device archived the project is kept', async () => {
  await openLists([], [studio, personal])
  await openDrawer()
  await act(() => fireEvent(screen.getByRole('button', { name: 'Студия' }), 'longPress'))
  await choose('Переименовать')
  await type(name, 'Студия дизайна')
  await otherDevice(() => archive('Студия', true))
  expect(screen.getByLabelText(name)).toHaveDisplayValue('Студия дизайна')
  await submit(name)
  expect(device.projects.get('guest')![0]).toMatchObject({ name: 'Студия дизайна', archived: true })
  expect(screen.getByRole('button', { name: 'Архив проектов, проектов: 1' })).toBeVisible()
})

test('a rename that could not be written stays in the heading with its revision', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openLists([], [studio])
  await showList('Студия')
  await press('Меню проекта Студия')
  await choose('Переименовать')
  await type(name, 'Студия дизайна')
  device.failWrites = true
  await showList(/^Входящие/)
  expect(names()).toEqual(['Студия'])
  await showList('Студия')
  expect(screen.getByLabelText(name)).toHaveDisplayValue('Студия дизайна')
  device.failWrites = false
  await appBecomes('background')
  expect(names()).toEqual(['Студия дизайна'])
  expect(header('Студия дизайна')).toBeVisible()
})

test('a change of a project that could not be written is told and tried again', async () => {
  await openLists([], [studio])
  await showList('Студия')
  device.failWrites = true
  await press('Меню проекта Студия')
  await choose('В архив')
  const failed = 'Не удалось отправить проект в архив. Повторите попытку.'
  expect(await screen.findByText(failed)).toBeVisible()
  device.failWrites = false
  await press('Меню проекта Студия')
  await choose('В архив')
  expect(await screen.findByText('Проект · в архиве')).toBeVisible()
  expect(screen.queryByText(failed)).toBeNull()
})

test('a final refusal of the server is told at the project', async () => {
  device.projectDelivery = { state: 'conflict', group: 'name' }
  await openLists([], [studio])
  await openDrawer()
  const told = 'Конфликт: на сервере другое название'
  await press('Студия, ' + told)
  expect(screen.getByText(told)).toBeVisible()
})

test('what was typed in a task another device archived with its project is kept with it', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await openLists([{ title: 'Макет', project: studio, scheduledOn: today() }], [studio])
  await press('Макет, Сегодня')
  await type('Название задачи', 'Макет лендинга')
  await otherDevice(() => archive('Студия', true))
  expect(
    screen.getByText('Проект задачи в архиве. Восстановите его, чтобы сохранить.'),
  ).toBeVisible()
  expect(screen.getByText('Не сохранено: Макет лендинга')).toBeVisible()
  await press('Назад')
  const answers = alert.mock.lastCall![2]!
  expect(answers.map(({ text }) => text)).toEqual(['Отмена', 'Не сохранять', 'Восстановить проект'])
  await act(async () => answers[2]!.onPress!())
  expect(stored()).toMatchObject([{ title: 'Макет лендинга' }])
  expect(device.projects.get('guest')).toMatchObject([{ archived: false }])
  expect(header('Детали задачи')).toBeNull()
})

test('a note typed while another device archived the project is saved once it is back', async () => {
  await openLists([{ title: 'Макет', project: studio, scheduledOn: today() }], [studio])
  await press('Макет, Сегодня')
  await act(async () => void fireEvent.press(screen.getByText('Добавить заметку')))
  await act(() => fireEvent.changeText(noteInput(), 'Две версии'))
  await otherDevice(() => archive('Студия', true))
  expect(screen.getByText('Две версии')).toBeVisible()
  expect(stored()[0]!.note ?? null).toBeNull()

  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await press('Назад')
  expect(alert.mock.lastCall![0]).toBe('Заметка не сохранена')
  const answers = alert.mock.lastCall![2]!
  await act(async () => answers.find(({ text }) => text === 'Восстановить проект')!.onPress!())
  expect(stored()).toMatchObject([{ note: 'Две версии' }])
  expect(device.projects.get('guest')).toMatchObject([{ archived: false }])
})

test('a new project and a new name show wherever the project is named', async () => {
  await openLists([{ title: 'Макет', project: studio, scheduledOn: today() }], [studio])
  await openDrawer()
  await press('Новый проект')
  await type(newName, 'Ремонт')
  await submit(newName)
  await act(() => fireEvent(screen.getAllByTestId('project')[0]!, 'longPress'))
  await choose('Переименовать')
  await type(name, 'Студия дизайна')
  await submit(name)
  await press(/^Следующие 7 дней/)

  await press('Макет, Сегодня, Студия дизайна')
  await press('Проект: Студия дизайна')
  expect(screen.getAllByRole('radio').map((choice) => choice.props.accessibilityLabel)).toEqual([
    'Входящие',
    'Студия дизайна',
    'Ремонт',
  ])
  expect(stored()).toMatchObject([{ project: { id: 'Студия' } }])
})

test('a project without a colour has a neutral ring for a dot', async () => {
  await render(<ProjectDot color={null} />)
  const ring = screen.root!.props.style
  expect(ring).toMatchObject({ backgroundColor: 'transparent', borderWidth: 1.5 })
  await render(<ProjectDot color="studio" />)
  expect(screen.root!.props.style).toMatchObject({ borderWidth: 0 })
  expect(screen.root!.props.style.backgroundColor).not.toBe('transparent')
})

test('a second quick tap does not restore the project that took the place of the first', async () => {
  const now = jest.spyOn(Date, 'now')
  await openLists(
    [],
    [aProject('Первый', { archived: true }), aProject('Второй', { archived: true })],
  )
  const active = () =>
    device.projects.get('guest')!.flatMap(({ name, archived }) => (archived ? [] : [name]))
  await openDrawer()
  await press(/^Архив проектов/)
  now.mockReturnValue(10_000)
  await press('Восстановить: Первый')
  now.mockReturnValue(10_400)
  await press('Восстановить: Второй')
  expect(active()).toEqual(['Первый'])
  now.mockReturnValue(10_600)
  await press('Восстановить: Второй')
  expect(active()).toEqual(['Первый', 'Второй'])
})

test('the system back in the heading gives up the name typed there', async () => {
  const backs: Parameters<typeof BackHandler.addEventListener>[1][] = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, listener) => {
    backs.push(listener)
    return { remove: () => void backs.splice(backs.indexOf(listener), 1) }
  })
  await openLists([], [studio, personal])
  await showList('Личное')
  await press('Меню проекта Личное')
  await choose('Переименовать')
  await type(name, 'Дом')

  let handled: unknown
  await act(async () => void (handled = backs.at(-1)!(undefined!)))
  expect(handled).toBe(true)
  expect(screen.queryByLabelText(name)).toBeNull()
  expect(header('Личное')).toBeVisible()
  // Without a name to give up the back belongs to the system.
  expect(backs).toEqual([])
  expect(names()).toEqual(['Студия', 'Личное'])
})

test('another name is typed once the one that could not be saved is given up', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await openLists([], [studio, personal])
  await showList('Студия')
  await press('Меню проекта Студия')
  await choose('Переименовать')
  await type(name, 'Студия дизайна')
  device.failWrites = true
  await showList('Личное')
  await press('Меню проекта Личное')
  await choose('Переименовать')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Название «Студия дизайна» не сохранено',
    'Не удалось сохранить название. Повторите попытку.',
  ])
  // Until the user answers, the name waits in its own field.
  expect(screen.queryByLabelText(name)).toBeNull()
  await showList('Студия')
  expect(screen.getByLabelText(name)).toHaveDisplayValue('Студия дизайна')
  // The drawer goes on with the name that waits.
  await openDrawer()
  await act(() => fireEvent(screen.getByRole('button', { name: 'Личное' }), 'longPress'))
  await choose('Переименовать')
  await act(async () =>
    alert.mock.lastCall![2]!.find(({ text }) => text === 'Отменить правку')!.onPress!(),
  )
  expect(screen.getByLabelText(name)).toHaveDisplayValue('Личное')
  expect(screen.getByRole('button', { name: 'Студия' })).toBeVisible()
})

test('a change that failed is told at its project alone, and by its name in the drawer', async () => {
  await openLists([{ title: 'Лекция', project: studio }], [studio, personal])
  await showList(/^Студия/)
  device.failWrites = true
  await press('Меню проекта Студия')
  await choose('В архив')
  const failed = 'Не удалось отправить проект в архив. Повторите попытку.'
  expect(await screen.findByText(failed)).toBeVisible()
  await openDrawer()
  expect(screen.getByText('«Студия». ' + failed)).toBeVisible()
  await press('Личное')
  expect(header('Личное')).toBeVisible()
  expect(screen.queryByText(failed)).toBeNull()
})

test('leaving an emptied name gives the renaming up, and only «Готово» tells what is missing', async () => {
  await openLists([], [studio])
  await showList('Студия')
  await press('Меню проекта Студия')
  await choose('Переименовать')
  await type(name, ' ')
  await submit(name)
  expect(screen.getByText('Введите название проекта.')).toBeVisible()
  await leave(name)
  expect(screen.queryByLabelText(name)).toBeNull()
  expect(header('Студия')).toBeVisible()
  expect(names()).toEqual(['Студия'])
})

test('«Отмена» does not take back a name that is being written', async () => {
  await openLists()
  await openDrawer()
  await press('Новый проект')
  await type(newName, 'Ремонт')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await submit(newName)
  await press('Отмена')
  expect(screen.getByLabelText(newName)).toHaveDisplayValue('Ремонт')
  await act(async () => written())
  expect(names()).toEqual(['Ремонт'])
  expect(screen.queryByLabelText(newName)).toBeNull()
})

test('leaving the account saves the typed names or tells that one is not saved', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openLists([], [studio])
  await showList('Студия')
  await press('Меню проекта Студия')
  await choose('Переименовать')
  await type(name, 'Студия дизайна')
  const save = async () => {
    let lost: string | null | undefined
    await act(async () => void (lost = await saveUnsavedInput()))
    return lost
  }
  device.failWrites = true
  expect(await save()).toBe('Название проекта не сохранено. Если сменить аккаунт, оно пропадёт.')
  device.failWrites = false
  expect(await save()).toBeNull()
  expect(names()).toEqual(['Студия дизайна'])
  expect(await save()).toBeNull()
})

test('a project the server refused to create is offered for no task', async () => {
  device.projectDelivery = { state: 'rejected', reason: 'invalid' }
  await openLists([{ title: 'Макет', scheduledOn: today() }], [studio])
  await press('Макет, Сегодня')
  await press('Проект: Входящие')
  expect(screen.getAllByRole('radio')).toHaveLength(1)
  await act(() => fireEvent.press(screen.getByRole('radio', { name: 'Входящие' })))
  await press('Назад')
  await showList(/^Студия/)
  expect(header('Студия')).toBeVisible()
  expect(screen.queryByTestId('new-task')).toBeNull()
})
