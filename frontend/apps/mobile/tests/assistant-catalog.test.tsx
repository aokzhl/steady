import type { CatalogEntry, ProposedChange, ProposedRepeat } from '@steady/task-sync'
import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { a, ask, leavePhone, newPhone, openChat, play, settled } from './assistant-app'
import { recording, serviceOf } from './fake-assistant'
import { device, fakeSpace } from './fake-task-space'
import { aLabel, aProject } from './task-page'

// The cards of projects, labels and repeats: what the user corrects in them, what is in the way and what they tell.
// The functions of the device are played by the test; what a decision writes is the business of @steady/task-sync.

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
jest.mock('@steady/task-sync', () => {
  const open =
    (state: 'local' | 'confirmed') =>
    ({ database }: { database: unknown }) =>
      jest
        .requireActual<{ fakeSpace: typeof fakeSpace }>('./fake-task-space')
        .fakeSpace(database, { state })
  return { openAccountTasks: open('confirmed'), openGuestTasks: open('local') }
})
jest.mock('@steady/assistant-client', () => ({
  ...jest.requireActual<object>('./fake-assistant'),
  references: { parse: (given: unknown) => given },
}))

beforeEach(async () => {
  await newPhone()
  device.projects.set('accounts/' + a.id, [aProject('Студия', { color: 'studio' })])
  device.labels.set('accounts/' + a.id, [aLabel('важное'), aLabel('чтение')])
})
afterEach(leavePhone)

const waiting = { result: null, version: 0, isTold: true }
/** What the function `name` proposes from now on. */
function proposes(name: string, change: ProposedChange) {
  const { readings, decisions } = serviceOf(a.id).functions
  readings.set(name, ({ call }) => ({
    ...{ kind: 'proposed', change, state: decisions.get(call) ?? waiting },
  }))
}
/** The chat with the card of `change`, which the recording `name` asks for with the function `of`. */
async function openCard(name: string, of: string, change: ProposedChange) {
  proposes(of, change)
  await openChat()
  await ask(recording(name).asked)
  await play(name, 1)
}
const entry = (
  index: number,
  more: Partial<CatalogEntry> & Pick<CatalogEntry, 'action' | 'name'>,
): CatalogEntry => ({
  ...{ index, id: `new-${index}`, color: null, before: null, tasks: null },
  ...{ isInArchive: false, problem: null, isDone: false },
  ...more,
})
const openCatalog = (name: string, ...entries: CatalogEntry[]) =>
  openCard(name, 'propose_catalog', { kind: 'catalog', entries })
const studio = { name: 'Студия', color: 'studio', archived: false } as const

const card = () => within(screen.getByTestId('proposal'))
const rowOf = (index: number) => within(screen.getAllByTestId('proposal-row')[index]!)
const apply = () => screen.getByTestId('apply-proposal')
const press = async (of: ReturnType<typeof card>, id: string) => {
  await act(async () => void fireEvent.press(of.getByTestId(id)))
  await settled()
}
const write = (of: ReturnType<typeof card>, name: string) =>
  act(async () => void fireEvent.changeText(of.getByTestId('proposal-title'), name))
const decided = () => serviceOf(a.id).functions.decided

test('the name and the colour of a new project are corrected in the card and applied as it shows them', async () => {
  const created = entry(0, { action: 'create_project', name: 'Ремонт', color: 'amber' })
  await openCatalog('project-create', created)
  expect(card().getByRole('header', { name: 'Новый проект' })).toBeOnTheScreen()
  // The only change is not one to leave out.
  expect(card().queryByRole('checkbox')).toBeNull()
  expect(card().getByRole('button', { name: 'Цвет: Жёлтый' })).toBeOnTheScreen()
  await write(card(), ' ')
  expect(apply()).toBeDisabled()
  await write(card(), 'Дача')
  await press(card(), 'color-pick')
  await act(async () => void fireEvent.press(screen.getByRole('radio', { name: 'Бирюзовый' })))
  expect(card().getByRole('button', { name: 'Цвет: Бирюзовый' })).toBeOnTheScreen()

  expect(apply()).toHaveAccessibleName('Создать')
  await press(card(), 'apply-proposal')
  expect(decided()).toEqual([
    {
      kind: 'apply',
      change: { kind: 'catalog', changes: [{ index: 0, name: 'Дача', color: 'teal' }] },
    },
  ])
  expect(card().getByText('Создано')).toBeOnTheScreen()
  expect(card().getByText('Дача')).toBeOnTheScreen()
  expect(card().getByText('Бирюзовый')).toBeOnTheScreen()
  expect(card().queryByTestId('proposal-title')).toBeNull()

  await press(card(), 'undo-proposal')
  expect(card().getByTestId('proposal-title').props.value).toBe('Дача')
  expect(apply()).toBeEnabled()
})

test('a project is told as it is and as it will be, with what becomes of its tasks', async () => {
  const of = { id: 'Студия', before: studio, color: 'studio' } as const
  await openCatalog(
    'catalog-many',
    entry(0, { ...of, action: 'rename_project', name: 'Мастерская', tasks: 7 }),
    entry(1, { ...of, action: 'recolor_project', name: 'Студия', color: 'violet' }),
    entry(2, { ...of, action: 'archive_project', name: 'Студия', tasks: 7 }),
    entry(3, { ...of, action: 'restore_project', name: 'Студия', problem: 'Проект не в архиве.' }),
  )
  expect(card().getByRole('header', { name: 'Проекты и метки' })).toBeOnTheScreen()
  expect(rowOf(0).getByText('Студия')).toBeOnTheScreen()
  expect(rowOf(0).getByTestId('proposal-title').props.value).toBe('Мастерская')
  expect(rowOf(0).getByText('Название проекта')).toBeOnTheScreen()
  expect(rowOf(0).getByText('7 задач')).toBeOnTheScreen()
  expect(rowOf(1).getByText('Синий')).toBeOnTheScreen()
  expect(rowOf(1).getByRole('button', { name: 'Цвет: Фиолетовый' })).toBeOnTheScreen()
  expect(rowOf(2).getByText('Проект в архив')).toBeOnTheScreen()
  expect(rowOf(2).getByText('7 задач скроются из общих списков и календаря')).toBeOnTheScreen()
  expect(rowOf(3).getByText('Проект не в архиве.')).toBeOnTheScreen()
  expect(rowOf(3).getByRole('checkbox')).toBeDisabled()

  await press(rowOf(0), 'choose-row')
  expect(apply()).toHaveAccessibleName('Применить 2')
  await press(card(), 'apply-proposal')
  // What was left out is not in the card any more.
  expect(screen.getAllByTestId('proposal-row')).toHaveLength(2)
  expect(card().getByText('Применено: 2')).toBeOnTheScreen()
})

test('a taken name of a label tells why, and nothing is applied until it is another one or left out', async () => {
  await openCatalog(
    'catalog-many',
    entry(0, { action: 'create_label', name: 'Важное' }),
    entry(1, { action: 'create_label', name: 'срочно' }),
  )
  const taken = 'Метка «важное» уже есть. Выберите другое название.'
  expect(rowOf(0).getByText(taken)).toBeOnTheScreen()
  expect(apply()).toBeDisabled()
  await press(rowOf(0), 'choose-row')
  expect(card().queryByText(taken)).toBeNull()
  expect(apply()).toBeEnabled()
  await press(rowOf(0), 'choose-row')
  // Taken by the other one of the card.
  await write(rowOf(0), 'Срочно')
  expect(rowOf(1).getByText('Метка «Срочно» уже есть. Выберите другое название.')).toBeOnTheScreen()
  await write(rowOf(0), 'горит')
  await press(card(), 'apply-proposal')
  expect(decided()).toMatchObject([
    { change: { changes: [{ index: 0, name: 'горит' }, { index: 1 }] } },
  ])
})

test('a change of a label that is gone does not hold back the others, whatever name it was to give', async () => {
  const problem = 'Метка удалена.'
  await openCatalog(
    'catalog-many',
    entry(0, { action: 'rename_label', name: 'важное', problem }),
    entry(1, { action: 'create_project', name: 'Ремонт' }),
  )
  expect(rowOf(0).getByText(problem)).toBeOnTheScreen()
  expect(apply()).toHaveAccessibleName('Применить')
  expect(apply()).toBeEnabled()
})

const before = { name: 'чтение', color: null, archived: false }
const goes = entry(0, {
  ...{ action: 'delete_label', id: 'чтение', name: 'чтение', before, tasks: 3 },
})

test('a label that goes tells of its tasks, and stays when declined', async () => {
  await openCatalog('label-delete', goes)
  expect(card().getByRole('header', { name: 'Удаление метки' })).toBeOnTheScreen()
  expect(card().getByText('Снимется с 3 задач, сами задачи останутся')).toBeOnTheScreen()
  expect(card().queryByRole('checkbox')).toBeNull()
  expect(card().queryByTestId('proposal-title')).toBeNull()
  expect(apply()).toHaveAccessibleName('Удалить')
  await press(card(), 'decline-proposal')
  expect(card().getByText('чтение')).toBeOnTheScreen()
  expect(card().getByText('Ничего не изменилось')).toBeOnTheScreen()
})

test('after a note the deletion of a label waits to be chosen, even when it is the only change', async () => {
  serviceOf(a.id).functions.readings.set('search_notes', () => ({
    ...{ kind: 'answered', result: null, notes: [{ task: 'note', title: 'Курс' }] },
  }))
  // The recording of a deletion after a search; what it proposes is this one.
  await openCard('delete-after-search', 'propose_delete', { kind: 'catalog', entries: [goes] })
  expect(card().getByText(/прочитав заметку «Курс»/)).toBeOnTheScreen()
  expect(apply()).toBeDisabled()
  await press(card(), 'choose-row')
  expect(apply()).toBeEnabled()
})

test('a card that is out of date applies nothing, and read anew keeps what was corrected', async () => {
  const was = { name: 'важное', color: null, archived: false }
  const renamed = { action: 'rename_label', id: 'важное', name: 'срочное', tasks: 1 } as const
  await openCatalog('label-rename', entry(0, { ...renamed, before: was }))
  await write(card(), 'горит')
  const { functions } = serviceOf(a.id)
  functions.goesStale()
  await press(card(), 'apply-proposal')
  expect(screen.queryByTestId('apply-proposal')).toBeNull()
  const before = { ...was, name: 'главное' }
  proposes('propose_catalog', { kind: 'catalog', entries: [entry(0, { ...renamed, before })] })
  await press(card(), 'refresh-proposal')
  expect(card().getByText('главное')).toBeOnTheScreen()
  expect(card().getByTestId('proposal-title').props.value).toBe('горит')
  await press(card(), 'apply-proposal')
  expect(card().getByText('Переименовано')).toBeOnTheScreen()
})

const walk: ProposedRepeat = {
  ...{ kind: 'repeat', task: 'task-0', title: 'Прогулка', project: 'Студия', turn: 'changes' },
  ...{ from: '2026-12-22', last: null, dropped: [], rule: '', oneOff: null, problem: null },
  ...{ repeat: { kind: 'days', days: [2, 4] }, time: null },
  before: { repeat: { kind: 'daily' }, time: null },
  asked: { kind: 'repeat', task: 'task-0', repeat: null, ends: false, from: null, time: null },
}
const rows = () =>
  card()
    .getAllByTestId('changed-row')
    .map((row) => row.props.accessibilityLabel as string)
const past = 'Прошлые дни, отметки, пропуски и переносы не изменятся'

test('another rule is told as it was and as it will be, with the day it holds from', async () => {
  await openCard('repeat', 'propose_repeat', walk)
  expect(card().getByRole('header', { name: 'Повтор' })).toBeOnTheScreen()
  expect(card().getByText('Прогулка')).toBeOnTheScreen()
  expect(card().getByText('Студия')).toBeOnTheScreen()
  expect(rows()).toEqual([
    'Повтор: Каждый день, станет По вторникам и четвергам',
    'С какого дня: Сегодня, 22 дек.',
  ])
  expect(card().getByText(past)).toBeOnTheScreen()
  await press(card(), 'apply-proposal')
  expect(decided()).toEqual([{ kind: 'apply', change: { kind: 'repeat' } }])
  expect(card().getByText('Изменено')).toBeOnTheScreen()
  expect(rows()).toHaveLength(2)
  await press(card(), 'undo-proposal')
  expect(apply()).toBeEnabled()
})

test('a series that begins has no past, and one that cannot change tells why', async () => {
  const begins = { ...walk, turn: 'starts', before: { repeat: null, time: null } } as const
  const problem = 'Задача уже выполнена. Можно предложить новую, с повтором.'
  await openCard('repeat-new', 'propose_repeat', { ...begins, problem })
  expect(rows()[0]).toBe('Повтор: Не повторяется, станет По вторникам и четвергам')
  expect(card().queryByText(past)).toBeNull()
  expect(card().getByText(problem)).toBeOnTheScreen()
  expect(apply()).toBeDisabled()
})
