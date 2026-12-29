import { act, fireEvent, screen } from '@testing-library/react-native'
import {
  Alert,
  AppState,
  Keyboard,
  Linking,
  Platform,
  useColorScheme,
  type AppStateStatus,
} from 'react-native'
import { accountStore } from '@/modules/account'
import { noteEditor, noteInput } from './fake-note-editor'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, restartApp, showList, stopApp, systemBack } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
// Nobody is signed in: the note of the guest follows the same rules as an account's.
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
const openURL = jest.spyOn(Linking, 'openURL')
/** Who follows the app going to the background and back. */
const appStateListeners = new Set<(state: AppStateStatus) => void>()
const keyboardListeners = new Map<string, Set<() => void>>()
/** The keyboard tells everyone who follows it. */
const keyboard = (event: string) =>
  act(async () => keyboardListeners.get(event)!.forEach((listener) => listener()))

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appStateListeners.add(listener as (state: AppStateStatus) => void)
    return {
      remove: () => appStateListeners.delete(listener as (state: AppStateStatus) => void),
    } as ReturnType<typeof AppState.addEventListener>
  })
  jest.spyOn(Keyboard, 'addListener').mockImplementation((event, listener) => {
    const listeners = keyboardListeners.get(event) ?? new Set()
    keyboardListeners.set(event, listeners.add(listener as () => void))
    return { remove: () => listeners.delete(listener as () => void) } as unknown as ReturnType<
      typeof Keyboard.addListener
    >
  })
  device.reset()
  noteEditor.reset()
  jest.mocked(useColorScheme).mockReturnValue('light')
  alert.mockClear()
  openURL.mockReset().mockResolvedValue(undefined)
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.useRealTimers()
})

const stored = () => device.files.get('guest')!
const typeNote = (text: string) => act(() => fireEvent.changeText(noteInput(), text))
const isEditing = () => screen.queryByLabelText('Форматирование') !== null
const detailsAreOpen = () => screen.queryByRole('header', { name: 'Детали задачи' }) !== null
const pause = () => act(async () => void (await jest.advanceTimersByTimeAsync(1000)))
const answer = (name: string) =>
  act(async () => alert.mock.lastCall![2]!.find(({ text }) => text === name)!.onPress!())
const appBecomes = (state: AppStateStatus) =>
  act(async () => {
    for (const listener of [...appStateListeners]) listener(state)
  })
/** The note takes the focus from the address of a link, as the phone tells. */
const addressLeft = () => act(async () => fireEvent(screen.getByLabelText('Адрес ссылки'), 'blur'))
/** The user taps `text` of the note. */
const tap = (text: string | RegExp) =>
  act(async () => {
    await fireEvent.press(screen.getByText(text))
  })

async function openTask(note: string | null = null) {
  await openLists()
  device.files.set('guest', [
    {
      id: 'occurrence',
      taskId: 'task',
      title: 'Отчёт',
      completed: false,
      delivery: { state: 'local' },
      scheduledOn: '2026-12-22',
      plannedTime: null,
      completedAt: null,
      note,
    },
  ])
  await act(() => device.spaces.at(-1)!.publish())
  await press('Отчёт, Сегодня')
}

test('a typed note saves itself after a pause and stays after a restart', async () => {
  await openTask()
  // Nothing to tell about a note nobody wrote.
  expect(screen.queryByText('Сохранено')).toBeNull()
  expect(isEditing()).toBe(false)
  await tap('Добавить заметку')
  expect(isEditing()).toBe(true)
  await typeNote('Собрать цифры')
  expect(screen.getByText('Сохраняется…')).toBeVisible()
  await typeNote('Собрать цифры\nза год')
  expect(device.notes).toEqual([])
  await pause()
  expect(screen.getByText('Сохранено')).toBeVisible()
  expect(device.notes).toEqual([{ note: 'Собрать цифры\nза год', basedOn: 1 }])
  await press('Готово')
  expect(isEditing()).toBe(false)
  expect(detailsAreOpen()).toBe(true)
  expect(screen.getByText('за год')).toBeVisible()

  await restartApp()
  await press('Отчёт, Сегодня')
  expect(screen.getByText('Собрать цифры')).toBeVisible()
  expect(screen.getByText('Сохранено')).toBeVisible()
  // An emptied note is none.
  await tap('Собрать цифры')
  await typeNote('')
  await press('Готово')
  expect(stored()[0]!.note).toBeNull()
  expect(screen.getByText('Добавить заметку')).toBeVisible()
  expect(screen.getByText('Сохранено')).toBeVisible()
})

test.each([
  ['«Назад»', () => press('Назад')],
  ['the system back', () => systemBack('Детали задачи')],
  ['the app leaving the foreground', () => appBecomes('background')],
  ['the keyboard going away', () => keyboard('keyboardDidHide')],
  ['another field', () => act(async () => fireEvent(noteInput(), 'blur'))],
  ['the schedule', () => press('Сегодня')],
  ['the space closing', async () => void (await screen.unmount())],
])('%s saves the typed note at once', async (_, leave) => {
  await openTask()
  await tap('Добавить заметку')
  await typeNote('Собрать цифры')
  await leave()
  expect(stored()[0]!.note).toBe('Собрать цифры')
  expect(alert).not.toHaveBeenCalled()
})

test('the bar goes with the keyboard, and the note stays open while the keyboard is changed', async () => {
  await openTask()
  await tap('Добавить заметку')
  await keyboard('keyboardDidShow')
  await typeNote('Собрать')
  await keyboard('keyboardDidHide')
  expect(isEditing()).toBe(false)
  await act(async () => jest.advanceTimersByTime(1000))
  await keyboard('keyboardDidShow')
  expect(isEditing()).toBe(true)
  await typeNote('Собрать цифры')
  await keyboard('keyboardDidHide')
  await act(async () => jest.advanceTimersByTime(5000))
  // The keyboard did not return, so the note is shown as text again.
  expect(screen.queryByLabelText('Заметка')).toBeNull()
  expect(screen.getByText('Собрать цифры')).toBeVisible()
})

test('the address field stays until the note has its focus: going away earlier, it hides the keyboard', async () => {
  await openTask()
  await tap('Добавить заметку')
  await typeNote('Бриф: ')
  const address = () => screen.queryByLabelText('Адрес ссылки')
  const addLink = async () => {
    await press('Ссылка')
    await act(() => fireEvent.changeText(address()!, 'example.com/m'))
    noteEditor.reset()
    await press('Добавить')
  }
  await addLink()
  expect(noteEditor.commands[0]).toEqual(['focus'])
  expect(address()).toBeVisible()
  // A second tap on the button adds no second link.
  await press('Добавить')
  expect(noteEditor.commands.filter(([name]) => name === 'setLink')).toHaveLength(1)
  await addressLeft()
  expect(address()).toBeNull()
  expect(isEditing()).toBe(true)

  // It also goes away if it tells nothing.
  await addLink()
  await pause()
  expect(address()).toBeNull()
  expect(isEditing()).toBe(true)
})

test('a note is shown with its format, and a link opens in the browser', async () => {
  await openTask(
    'Собрать **две версии**\n- Проверить ==контраст==\n3. третий\n[макет](https://example.com/m)',
  )
  expect(screen.getByText('две версии')).toHaveStyle({ fontWeight: '700' })
  expect(screen.getByText('контраст')).toHaveStyle({ backgroundColor: '#F2C14E70' })
  expect(screen.getByText('3.')).toBeVisible()
  await act(() => fireEvent.press(screen.getByRole('link', { name: 'макет' })))
  expect(openURL).toHaveBeenCalledWith('https://example.com/m')
  expect(isEditing()).toBe(false)

  // Opening the note alone changes nothing; the caret goes to the end of the tapped line.
  await tap(/^Проверить/)
  expect(noteEditor.commands).toEqual([['setSelection', 37, 37], ['focus']])
  await press('Готово')
  expect(device.notes).toEqual([])
})

test('the formats of the editor are kept, and the toolbar tells the ones at the selection', async () => {
  await openTask('макет готов')
  await tap('макет готов')
  noteEditor.reset()
  const button = (name: string) => screen.getByRole('button', { name })
  await noteEditor.select('макет')
  expect(button('Жирный')).not.toBeSelected()
  await press('Жирный')
  await press('Выделение')
  await noteEditor.select('макет', { bold: true, backgroundColor: '#F2C14E70' })
  expect(button('Жирный')).toBeSelected()
  expect(button('Выделение')).toBeSelected()
  await press('Выделение')
  await press('Маркированный список')
  await press('Нумерованный список')
  expect(noteEditor.commands).toEqual([
    ['toggleBold'],
    ['setStyle', { backgroundColor: '#F2C14E70' }],
    ['setStyle', { backgroundColor: null }],
    ['toggleUnorderedList'],
    ['toggleOrderedList'],
  ])
  await noteEditor.become('<html>\n<ol>\n<li><b>макет</b> готов</li>\n</ol>\n</html>')
  await press('Готово')
  expect(stored()[0]!.note).toBe('1. **макет** готов')
})

describe('an open note after the theme has changed', () => {
  /** The system changes its theme while `Проверить` is selected. */
  async function change(theme: 'light' | 'dark') {
    jest.mocked(useColorScheme).mockReturnValue(theme)
    await noteEditor.select('Проверить')
  }
  const dark = { backgroundColor: '#D8AA6452' }
  const { OS } = Platform
  /** Once the note is open: on Android the opening itself sends the editor other commands. */
  const onAndroid = () => void (Platform.OS = 'android')
  afterEach(() => void (Platform.OS = OS))

  test('gets its highlights in the new colour on Android, and the selection back', async () => {
    await openTask('- Проверить ==контраст==\n3. третий ==**пункт**==')
    await tap(/^Проверить/)
    onAndroid()
    noteEditor.reset()
    await change('dark')
    expect(noteEditor.commands).toEqual([
      ['setSelection', 10, 18],
      ['setStyle', dark],
      ['setSelection', 29, 34],
      ['setStyle', dark],
      ['setSelection', 0, 9],
    ])
  })

  test('gets all of them at once on iOS, with the empty lines the editor has dropped at its end', async () => {
    await openTask('Проверить ==контраст==')
    await tap(/^Проверить/)
    const line = '<p>Проверить <span style="background-color: #F2C14E70">контраст</span></p>'
    await noteEditor.become(`<html>${line}<br><br></html>`)
    await noteEditor.caret(20)
    noteEditor.reset()
    noteEditor.answers = 'late'
    jest.mocked(useColorScheme).mockReturnValue('dark')
    await keyboard('keyboardDidHide')
    noteEditor.answers = 'now'
    await noteEditor.become(`<html>${line}</html>`)
    await noteEditor.caret(18)
    await pause()
    expect(noteEditor.commands).toEqual([
      ['setValue', `<html>${line.replace('#F2C14E70', '#D8AA6452')}<br><br></html>`],
      ['setSelection', 20, 20],
    ])
    await keyboard('keyboardDidShow')
    await press('Готово')
    expect(stored()[0]!.note).toBe('Проверить ==контраст==')
  })

  test('gets only the selection back where it has no highlight, as iOS forgets the format there', async () => {
    await openTask('- Проверить')
    await tap('Проверить')
    noteEditor.reset()
    await change('dark')
    expect(noteEditor.commands).toEqual([['setSelection', 0, 9]])
  })

  test('has the colour of the last theme when it changes there and back at once', async () => {
    await openTask('Проверить ==контраст==')
    await tap(/^Проверить/)
    onAndroid()
    noteEditor.reset()
    noteEditor.answers = 'late'
    await change('dark')
    await change('light')
    await noteEditor.answer()
    expect(noteEditor.commands.filter(([name]) => name === 'setStyle')).toEqual([])
  })

  test('finds the highlights where typing has moved them meanwhile', async () => {
    await openTask('Проверить ==контраст==')
    await tap(/^Проверить/)
    onAndroid()
    noteEditor.reset()
    noteEditor.answers = 'late'
    await change('dark')
    await noteEditor.become(
      '<html><p>Проверить всё <span style="background-color: #F2C14E70">контраст</span></p></html>',
    )
    noteEditor.answers = 'now'
    await noteEditor.answer()
    expect(noteEditor.commands).toEqual([])
    await pause()
    expect(noteEditor.commands.slice(0, 2)).toEqual([
      ['setSelection', 14, 22],
      ['setStyle', dark],
    ])
    await press('Готово')
    expect(stored()[0]!.note).toBe('Проверить всё ==контраст==')
  })

  test('is asked again when its editor leaves the question without an answer', async () => {
    await openTask('Проверить ==контраст==')
    await tap(/^Проверить/)
    onAndroid()
    noteEditor.reset()
    noteEditor.answers = 'late'
    await change('dark')
    noteEditor.answers = 'now'
    await pause()
    const commands = [
      ['setSelection', 10, 18],
      ['setStyle', dark],
      ['setSelection', 0, 9],
    ]
    expect(noteEditor.commands).toEqual(commands)
    // The first answer comes after all.
    await noteEditor.answer()
    expect(noteEditor.commands).toEqual(commands)
  })

  test('takes the first answer of a slow editor, once', async () => {
    await openTask('Проверить ==контраст **и** размер==')
    await tap(/^Проверить/)
    onAndroid()
    noteEditor.reset()
    noteEditor.answers = 'late'
    await change('dark')
    await pause()
    await noteEditor.answer()
    // What touches is one highlight.
    expect(noteEditor.commands).toEqual([
      ['setSelection', 10, 27],
      ['setStyle', dark],
      ['setSelection', 0, 9],
    ])
  })

  test('keeps the caret at the tapped line, of which the editor has told nothing', async () => {
    await openTask('Проверить ==контраст==\nи размер')
    await tap(/^Проверить/)
    noteEditor.reset()
    jest.mocked(useColorScheme).mockReturnValue('dark')
    await keyboard('keyboardDidHide')
    expect(noteEditor.commands.at(-1)).toEqual(['setSelection', 18, 18])
  })

  test('has nothing to save', async () => {
    // Spaces at the end are what the editor does not give back.
    await openTask('Проверить ==контраст==\n   ')
    await tap(/^Проверить/)
    await change('dark')
    await noteEditor.become(noteEditor.html.replace('#F2C14E70', '#D8AA6452'))
    await press('Готово')
    expect(device.notes).toEqual([])
  })
})

test('«Ссылка» asks for the address, which the selected text or the address itself shows', async () => {
  await openTask('макет готов')
  await tap('макет готов')
  noteEditor.reset()
  await noteEditor.select('макет')
  await press('Ссылка')
  // The address takes the keyboard from the note, which stays open.
  await act(async () => fireEvent(noteInput(), 'blur'))
  await act(() => fireEvent.changeText(screen.getByLabelText('Адрес ссылки'), 'не адрес'))
  await press('Добавить')
  expect(screen.getByRole('alert', { name: 'Введите адрес сайта или почты.' })).toBeVisible()
  await act(() => fireEvent.changeText(screen.getByLabelText('Адрес ссылки'), 'example.com/m'))
  await press('Добавить')
  await addressLeft()
  expect(isEditing()).toBe(true)
  expect(noteEditor.commands).toEqual([
    ['focus'],
    ['setLink', 0, 5, 'макет', 'https://example.com/m'],
  ])
  noteEditor.reset()
  await noteEditor.select('')
  await press('Ссылка')
  await act(() => fireEvent.changeText(screen.getByLabelText('Адрес ссылки'), 'example.com'))
  await act(() => fireEvent(screen.getByLabelText('Адрес ссылки'), 'submitEditing'))
  expect(noteEditor.commands).toContainEqual([
    'setLink',
    0,
    0,
    'example.com',
    'https://example.com',
  ])
})

test('a note that could not be written stays, and «Повторить» writes it once', async () => {
  await openTask()
  await tap('Добавить заметку')
  device.failWrites = true
  await typeNote('Собрать цифры')
  await pause()
  expect(screen.getByRole('alert', { name: 'Не сохранено · Повторить' })).toBeVisible()
  expect(noteInput()).toHaveDisplayValue('Собрать цифры')
  device.failWrites = false
  await press('Заметка не сохранена. Повторить')
  expect(screen.getByText('Сохранено')).toBeVisible()
  expect(device.notes).toHaveLength(1)
})

test('closing with a note that cannot be written asks to repeat or to give it up', async () => {
  await openTask('Было')
  await tap('Было')
  device.failWrites = true
  await typeNote('Стало')
  await press('Назад')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Заметка не сохранена',
    'Не удалось сохранить заметку. Повторите попытку.',
  ])
  await answer('Повторить')
  expect(alert).toHaveBeenCalledTimes(2)
  expect(detailsAreOpen()).toBe(true)
  expect(screen.getByText('Стало')).toBeVisible()
  await answer('Отменить правку')
  expect(detailsAreOpen()).toBe(false)
  device.failWrites = false
  await press('Отчёт, Сегодня')
  expect(screen.getByText('Было')).toBeVisible()
  expect(device.notes).toEqual([])
})

test('a note that is too long tells so and is not lost', async () => {
  await openTask()
  await tap('Добавить заметку')
  await typeNote('я'.repeat(50_001))
  await press('Готово')
  const problem = 'Сократите заметку до 50\u00a0000 символов. Сейчас 50\u00a0001.'
  expect(screen.getByRole('alert', { name: problem })).toBeVisible()
  await press('Назад')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual(['Заметка не сохранена', problem])
  // «Повторить» opens the note to be corrected.
  await answer('Повторить')
  await typeNote('я'.repeat(50_000))
  await press('Назад')
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]!.note).toHaveLength(50_000)
})

test('a note written after its space closed waits for the next details', async () => {
  await openTask()
  await tap('Добавить заметку')
  device.failWrites = true
  await typeNote('Собрать цифры')
  await restartApp()
  device.failWrites = false
  await press('Отчёт, Сегодня')
  expect(screen.getByText('Собрать цифры')).toBeVisible()
  await press('Назад')
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]!.note).toBe('Собрать цифры')
})

/** Another device changes the note. */
const arrives = (note: string, revision: number) =>
  act(() => {
    device.noteRevision = revision
    device.files.set('guest', [{ ...stored()[0]!, note }])
    device.spaces.at(-1)!.publish()
  })

test('a note from another device takes the place of an untouched one, not of a typed one', async () => {
  await openTask('Было')
  await tap('Было')
  await arrives('С Mac', 2)
  expect(noteInput()).toHaveDisplayValue('С Mac')
  expect(device.notes).toEqual([])
  await typeNote('С Mac и телефона')
  await arrives('Ещё с Mac', 3)
  expect(noteInput()).toHaveDisplayValue('С Mac и телефона')
  await press('Готово')
  // Focus finds the conflict by the revision the user typed on.
  expect(device.notes).toEqual([{ note: 'С Mac и телефона', basedOn: 2 }])
})

test('a deleted task shows its note to read only', async () => {
  await openTask('Собрать [цифры](https://example.com)')
  await press('Удалить задачу')
  await showList('Удалённые')
  await press(/^Отчёт/)
  expect(screen.getByText(/^Собрать/)).toBeVisible()
  await tap(/^Собрать/)
  expect(isEditing()).toBe(false)
  await act(() => fireEvent.press(screen.getByRole('link', { name: 'цифры' })))
  expect(openURL).toHaveBeenCalledWith('https://example.com')
})

test('a note typed while another device deletes the task comes back with the task', async () => {
  await openTask()
  await tap('Добавить заметку')
  await typeNote('Собрать цифры')
  device.files.set('guest', [{ ...stored()[0]!, deletedAt: '2026-12-22' }])
  await act(async () => device.spaces.at(-1)!.publish())
  expect(isEditing()).toBe(false)
  expect(screen.getByText('Собрать цифры')).toBeVisible()
  expect(screen.getByText('Задача удалена на другом устройстве.')).toBeVisible()
  await press('Восстановить')
  expect(stored()[0]).toMatchObject({ deletedAt: null, note: 'Собрать цифры' })
})

test('closing a deleted task offers to restore it with the note that was typed', async () => {
  await openTask()
  await tap('Добавить заметку')
  await typeNote('Собрать цифры')
  device.files.set('guest', [{ ...stored()[0]!, deletedAt: '2026-12-22' }])
  await act(async () => device.spaces.at(-1)!.publish())
  await press('Назад')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Заметка не сохранена',
    'Задача удалена на другом устройстве.',
  ])
  await answer('Восстановить')
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]).toMatchObject({ deletedAt: null, note: 'Собрать цифры' })
})

test('a note that waits for its deleted task is saved once the row restores the task', async () => {
  await openTask()
  await tap('Добавить заметку')
  await typeNote('Собрать цифры')
  device.files.set('guest', [{ ...stored()[0]!, deletedAt: '2026-12-22' }])
  await act(async () => device.spaces.at(-1)!.publish())
  // The details go with the space, which opens again.
  await restartApp()
  expect(detailsAreOpen()).toBe(false)
  await showList('Удалённые')
  await press('Восстановить: Отчёт')
  expect(stored()[0]).toMatchObject({ deletedAt: null, note: 'Собрать цифры' })
})

test('deleting keeps the typed note first and waits for one that cannot be kept', async () => {
  await openTask()
  await tap('Добавить заметку')
  await typeNote('Собрать цифры')
  await press('Готово')
  await tap('Собрать цифры')
  device.failWrites = true
  await typeNote('Собрать все цифры')
  await press('Готово')
  await press('Удалить задачу')
  expect(detailsAreOpen()).toBe(true)
  expect(stored()[0]!.deletedAt).toBeUndefined()
  device.failWrites = false
  await press('Удалить задачу')
  expect(stored()[0]).toMatchObject({
    note: 'Собрать все цифры',
    deletedAt: expect.any(String),
  })
})

const long = Array.from({ length: 1200 }, (_, index) => `Строка ${index}`).join('\n')
/** The HTML of `long` with `line` after it. */
const longHtml = (line: string) =>
  `<html>${long
    .split('\n')
    .map((text) => `<p>${text}</p>`)
    .join('')}${line}</html>`

describe('a long note, whose HTML the editor gives only when asked', () => {
  test('is kept at once as text, and with its formats after a pause', async () => {
    await openTask(long)
    await tap('Строка 7')
    await noteEditor.become(longHtml('<p><b>конец</b></p>'))
    expect(screen.getByText('Сохраняется…')).toBeVisible()
    await pause()
    await pause()
    expect(stored()[0]!.note).toBe(long + '\n**конец**')
    await noteEditor.become(longHtml('<p><b>конец</b> или нет</p>'))
    await press('Готово')
    expect(isEditing()).toBe(false)
    expect(stored()[0]!.note).toBe(long + '\n**конец** или нет')
  })

  test('is not lost when its details go away at once', async () => {
    await openTask(long)
    await tap('Строка 7')
    await typeNote(long + '\nконец')
    await restartApp()
    expect(stored()[0]!.note).toBe(long + '\nконец')
  })

  test('is not replaced by another device while the user types without a pause', async () => {
    await openTask(long)
    await tap('Строка 7')
    let typed = long + '\n'
    for (let letter = 0; letter < 15; letter += 1) {
      typed += 'а'
      await typeNote(typed)
      await act(async () => void (await jest.advanceTimersByTimeAsync(200)))
    }
    await arrives('С Mac', 2)
    expect(noteInput()).toHaveDisplayValue(typed)
    await press('Готово')
    expect(device.notes).toEqual([{ note: typed, basedOn: 1 }])
  })

  test('is asked for its HTML one at a time while the user types', async () => {
    await openTask(long)
    await tap('Строка 7')
    noteEditor.answers = 'late'
    for (let letter = 1; letter <= 30; letter += 1) {
      await typeNote(long + '\n' + 'а'.repeat(letter))
      await act(async () => void (await jest.advanceTimersByTimeAsync(200)))
    }
    expect(noteEditor.late).toHaveLength(1)
  })

  test('keeps the new text when a format changes while the editor answers', async () => {
    await openTask(long)
    await tap('Строка 7')
    await typeNote(long + '\nстарое')
    await pause()
    // For a while the note is short and gives its HTML by itself.
    await typeNote('мало')
    await pause()
    await typeNote(long + '\nновое')
    await pause()
    noteEditor.answers = 'late'
    await press('Жирный')
    await act(async () => void (await jest.advanceTimersByTimeAsync(450)))
    await press('Выделение')
    await noteEditor.answer()
    await screen.unmount()
    await pause()
    expect(stored()[0]!.note).toBe(long + '\nновое')
  })

  test('keeps the numbers the editor shows as text when its details go away at once', async () => {
    const lines = (...first: string[]) =>
      longHtml('').replace(
        '<html>',
        '<html>' + first.map((text) => (text ? `<p>${text}</p>` : '<br>')).join(''),
      )
    await openTask('1. раз\n1. два\n' + long)
    await tap('раз')
    await noteEditor.become(lines('1. раз', '', '1. два'))
    await pause()
    await noteEditor.become(lines('1. раз', '', '1. два!'))
    await restartApp()
    expect(stored()[0]!.note).toBe('1. раз\n\n1. два!\n' + long)
  })

  test('takes the answer of a slow editor late and stays open until then', async () => {
    await openTask(long)
    await tap('Строка 7')
    noteEditor.answers = 'late'
    await noteEditor.become(longHtml('<p><b>конец</b></p>'))
    await press('Готово')
    await act(async () => void (await jest.advanceTimersByTimeAsync(3100)))
    expect(noteInput()).toBeVisible()
    expect(screen.getByRole('alert', { name: 'Не сохранено · Повторить' })).toBeVisible()
    await noteEditor.answer()
    await noteEditor.answer()
    expect(screen.queryByRole('alert')).toBeNull()
    noteEditor.answers = 'now'
    await press('Готово')
    expect(isEditing()).toBe(false)
    expect(stored()[0]!.note).toBe(long + '\n**конец**')
  })

  test('is not closed while the editor fails to give it', async () => {
    await openTask(long)
    await tap('Строка 7')
    noteEditor.answers = 'failure'
    await noteEditor.become(longHtml('<p><b>конец</b></p>'))
    await press('Назад')
    expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
      'Заметка не сохранена',
      'Не удалось получить заметку из редактора. Повторите попытку.',
    ])
    expect(detailsAreOpen()).toBe(true)
    expect(noteInput()).toBeVisible()
    // The text itself is kept already.
    await pause()
    expect(stored()[0]!.note).toBe(long + '\nконец')
    noteEditor.answers = 'now'
    await press('Заметка не сохранена. Повторить')
    expect(screen.queryByRole('alert')).toBeNull()
    await press('Назад')
    expect(detailsAreOpen()).toBe(false)
    expect(stored()[0]!.note).toBe(long + '\n**конец**')
  })

  test('can be given up when the editor does not give it', async () => {
    await openTask(long)
    await tap('Строка 7')
    noteEditor.answers = 'failure'
    await typeNote(long + '\nконец')
    await press('Назад')
    await answer('Отменить правку')
    expect(detailsAreOpen()).toBe(false)
    await pause()
    expect(stored()[0]!.note).toBe(long)
  })
})

test('opening a note that the editor gives back differently changes nothing', async () => {
  const source = 'Раз\u200b [a](https://example.com/"b")\r\n1. два\n2\\. три\r\n'
  await openTask(source)
  await tap(/^Раз/)
  // What the editor made of it, first by itself and then for «Готово».
  await press('Готово')
  await pause()
  expect(device.notes).toEqual([])
  // A change of one line leaves the others as they were.
  await tap('два')
  await noteEditor.become(noteEditor.html.replace('два', 'двадцать'))
  await press('Готово')
  expect(stored()[0]!.note).toBe(
    'Раз\u200b [a](https://example.com/"b")\r\n1. двадцать\n2\\. три\r',
  )
})

test('the note of the full form is kept in the draft and given to the task', async () => {
  await openLists()
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Отчёт'))
  await press('Подробнее')
  await tap('Добавить заметку')
  await typeNote('Собрать цифры')
  expect(device.drafts.get('guest')).toMatchObject({ title: 'Отчёт', note: 'Собрать цифры' })
  await systemBack('Новая задача')

  await restartApp()
  await press('Новая задача')
  await press('Продолжить черновик')
  await tap('Собрать цифры')
  await noteEditor.become('<html>\n<p><b>Собрать</b> цифры</p>\n</html>')
  await press('Готово')
  await press('Создать задачу')
  expect(detailsAreOpen()).toBe(true)
  expect(stored()[0]!.note).toBe('**Собрать** цифры')
  expect(screen.getByText('Собрать')).toHaveStyle({ fontWeight: '700' })
})

test('a task is not created with a note that is too long', async () => {
  await openLists()
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Отчёт'))
  await press('Подробнее')
  await tap('Добавить заметку')
  await typeNote('я'.repeat(50_001))
  await press('Готово')
  await press('Создать задачу')
  expect(screen.getByRole('alert', { name: /^Сократите заметку/ })).toBeVisible()
  expect(stored()).toEqual([])
  expect(device.drafts.get('guest')!.note).toHaveLength(50_001)
})

test('the chips of the full form end the editing of its note', async () => {
  await openLists()
  await press('Новая задача')
  await press('Подробнее')
  await tap('Добавить заметку')
  await typeNote('Собрать цифры')
  await press('Сегодня')
  await press('Отмена')
  expect(screen.queryByLabelText('Заметка')).toBeNull()
  expect(screen.getByText('Собрать цифры')).toBeVisible()
  await tap('Собрать цифры')
  await press('Приоритет: Без приоритета')
  expect(screen.queryByLabelText('Заметка')).toBeNull()
})

test('«Удалить черновик» closes a note that is still open after the keyboard went away', async () => {
  await openLists()
  await press('Новая задача')
  await press('Подробнее')
  await tap('Добавить заметку')
  await typeNote('Собрать цифры')
  await keyboard('keyboardDidHide')
  await press('Удалить черновик')
  await answer('Удалить')
  expect(screen.queryByText('Собрать цифры')).toBeNull()
  expect(screen.queryByLabelText('Заметка')).toBeNull()
  expect(device.drafts.get('guest')).toBeUndefined()
})

test('undoing the creation of a task gives up its note that could not be saved', async () => {
  await openLists()
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Отчёт'))
  await press('Готово')
  await press('Отчёт, Сегодня')
  await tap('Добавить заметку')
  device.failWrites = true
  await typeNote('Собрать цифры')
  await pause()
  expect(screen.getByText('Не сохранено · Повторить')).toBeVisible()
  device.failWrites = false
  await press('Отменить')
  await pause()
  expect(detailsAreOpen()).toBe(false)
  expect(stored()).toEqual([])
  expect(device.notes).toEqual([])
})
