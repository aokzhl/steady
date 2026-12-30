import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { ScrollView } from 'react-native'
import type { Assistant } from '@steady/stores/assistant'
import type { ProposedChange, ProposedTask } from '@steady/task-sync'
import {
  a,
  ask,
  goTo,
  leavePhone,
  newPhone,
  openChat,
  play,
  send,
  settled,
  tap,
} from './assistant-app'
import { recording, serviceOf } from './fake-assistant'
import { goOnline } from './fake-phone'
import { device, fakeSpace } from './fake-task-space'
import { aLabel, aProject, press, restartApp } from './task-page'

// The card of new tasks and the common card of every Proposal: what the user corrects, decides and takes back. The
// functions of the device are played by the test; that they make no doubles is the business of @steady/task-sync.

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

// Only a past chat is open without the consent.
jest.mock('@/modules/assistant/ui/history-button', () => {
  const { Text } = jest.requireActual('react-native')
  return {
    HistoryButton: ({ assistant }: { assistant: Assistant }) => (
      <Text testID="open-past-chat" onPress={() => assistant.openChat(assistant.chat.id!)} />
    ),
  }
})
// How any card stands is told by the card of the settings, which has nothing of its own to correct.
jest.mock('@/modules/assistant/ui/changes/settings-card', () => {
  const { ChangeCard } = jest.requireActual('@/modules/assistant/ui/changes/change-card')
  return { SettingsCard: (props: object) => <ChangeCard {...props}>{() => null}</ChangeCard> }
})

const { asked } = recording('proposal')
const task = (title: string, more: Partial<ProposedTask> = {}): ProposedTask => ({
  ...{ title, day: null, time: null, project: null, labels: [], repeat: null, subtasks: [] },
  ...more,
})
/** Today is Tuesday, 22 December. */
const tasks = [
  task('Сходить к врачу', {
    ...{ day: '2026-12-23', time: '10:00', project: 'Личное', labels: ['важное'] },
  }),
  task('Собрать документы', { day: '2026-12-30', subtasks: ['Паспорт', 'Справка'] }),
  task('Зал', { day: '2026-12-28', repeat: { kind: 'days', days: [1] } }),
]

beforeEach(async () => {
  await newPhone()
  device.projects.set('accounts/' + a.id, [aProject('Личное'), aProject('Дом')])
  device.labels.set('accounts/' + a.id, [aLabel('важное')])
})
afterEach(leavePhone)

const waiting = { result: null, version: 0, isTold: true }
/** What the function `name` proposes from now on. */
const proposes = (name: string, change: () => ProposedChange) => {
  const { readings, decisions } = serviceOf(a.id).functions
  readings.set(name, ({ call }) => ({
    ...{ kind: 'proposed', change: change(), state: decisions.get(call) ?? waiting },
  }))
}
/** The chat with the card of the three tasks, which waits. */
async function openCard() {
  proposes('propose_create', () => ({ kind: 'create', tasks }))
  await openChat()
  await ask(asked)
  await play('proposal', 1)
}
const rows = () => screen.getAllByTestId('proposal-row').map((row) => within(row))
const rowOf = (index: number) => rows()[index]!
const card = () => within(screen.getByTestId('proposal'))
const apply = () => screen.getByTestId('apply-proposal')
const decided = () => serviceOf(a.id).functions.decided
const pressIn = (index: number, id: string) =>
  act(async () => void fireEvent.press(rowOf(index).getByTestId(id)))
const results = () => serviceOf(a.id).last().asked?.results

test('the tasks are corrected in the card and in the sheets of any task, and applied as it shows them', async () => {
  await openCard()
  expect(card().getByRole('header', { name: 'Новые задачи' })).toBeOnTheScreen()
  expect(rowOf(0).getByRole('button', { name: 'День: Завтра, 10:00' })).toBeOnTheScreen()
  expect(rowOf(0).getByText('важное')).toBeOnTheScreen()
  expect(rowOf(1).getByText('Паспорт')).toBeOnTheScreen()
  expect(rowOf(2).getByText('по понедельникам')).toBeOnTheScreen()
  expect(apply()).toHaveAccessibleName('Добавить 3')

  await act(
    async () =>
      void fireEvent.changeText(rowOf(0).getByTestId('proposal-title'), 'Записаться к терапевту'),
  )
  await pressIn(0, 'schedule-pick')
  await press('Сегодня')
  await press('Время, 10:00')
  await press('13:00')
  await press('Готово')
  await pressIn(0, 'project-pick')
  await act(async () => void fireEvent.press(screen.getByRole('radio', { name: 'Дом' })))
  await pressIn(1, 'choose-row')
  // A repeat begins on the first day it gives, and the card tells so before anything is created.
  await pressIn(2, 'schedule-pick')
  await press('Повтор, по дням недели')
  for (const name of ['среда', 'понедельник'])
    await act(async () => void fireEvent.press(screen.getByRole('checkbox', { name })))
  await press('Готово')
  expect(rowOf(2).getByRole('button', { name: 'День: 30 дек.' })).toBeOnTheScreen()
  expect(rowOf(2).getByText('по средам')).toBeOnTheScreen()
  expect(rowOf(0).getByRole('button', { name: 'День: Сегодня, 13:00' })).toBeOnTheScreen()
  expect(rowOf(0).getByRole('button', { name: 'Проект: Дом' })).toBeOnTheScreen()

  expect(apply()).toHaveAccessibleName('Добавить 2')
  await tap('apply-proposal')
  await settled()
  expect(card().getByText('Добавлено: 2')).toBeOnTheScreen()
  expect(rows()).toHaveLength(2)
  expect(rowOf(0).getByText('Записаться к терапевту')).toBeOnTheScreen()
  expect(rowOf(0).getByText('Сегодня, 13:00')).toBeOnTheScreen()
  expect(screen.queryByTestId('proposal-title')).toBeNull()
  // The model is told of the same.
  expect(results()).toMatchObject([
    {
      output: {
        status: 'applied',
        tasks: [
          { title: 'Записаться к терапевту', day: '2026-12-22', time: '13:00', project: 'Дом' },
          { title: 'Зал', day: '2026-12-30', repeat: { kind: 'days', days: [3] } },
        ],
      },
    },
  ])
})

test('nothing chosen or a task without a title is not applied, and two presses decide once', async () => {
  await openCard()
  for (const index of [0, 1]) await pressIn(index, 'choose-row')
  await act(async () => void fireEvent.changeText(rowOf(2).getByTestId('proposal-title'), ' '))
  expect(apply()).toBeDisabled()
  await pressIn(0, 'choose-row')
  const release = serviceOf(a.id).functions.holds()
  await tap('apply-proposal')
  expect(apply()).toBeDisabled()
  await tap('apply-proposal')
  release()
  await settled()
  expect(card().getByText('Добавлено: 1')).toBeOnTheScreen()
  expect(decided()).toHaveLength(1)
})

test('a title decided about while it is typed in lets the talk follow the answer again', async () => {
  await openCard()
  const title = rowOf(0).getByTestId('proposal-title')
  const field = { measureInWindow: () => {} }
  await act(async () => void fireEvent(title, 'focus', { currentTarget: field }))
  // The field comes into view with the next frame.
  await act(async () => void (await jest.advanceTimersByTimeAsync(20)))
  const toEnd = jest.spyOn(ScrollView.prototype as never, 'scrollToEnd')
  const grows = () =>
    act(async () => void fireEvent(screen.getByTestId('assistant-talk'), 'contentSizeChange', 1, 1))
  await grows()
  expect(toEnd).not.toHaveBeenCalled()
  await tap('apply-proposal')
  await settled()
  toEnd.mockClear()
  await grows()
  expect(toEnd).toHaveBeenCalledTimes(1)
  // Once more with the next frame, when what has come is drawn for certain.
  await act(async () => void (await jest.advanceTimersByTimeAsync(20)))
  expect(toEnd).toHaveBeenCalledTimes(2)
  // iOS tells of the end of that scroll as of one that was thrown: only the finger's own one is followed.
  const talk = screen.getByTestId('assistant-talk')
  await act(async () => void fireEvent(talk, 'momentumScrollEnd'))
  expect(toEnd).toHaveBeenCalledTimes(2)
  await act(async () => void fireEvent(talk, 'momentumScrollBegin'))
  await act(async () => void fireEvent(talk, 'momentumScrollEnd'))
  expect(toEnd).toHaveBeenCalledTimes(3)
})

test('«Отменить» brings the card back as it was corrected, and tells why it cannot', async () => {
  await openCard()
  await pressIn(1, 'choose-row')
  await tap('apply-proposal')
  await settled()
  const { api } = serviceOf(a.id)
  const { decide } = api
  const refusal = 'Эти задачи уже изменили. Ненужные удалите в списке.'
  api.decide = async () => ({ problem: refusal })
  await tap('undo-proposal')
  await settled()
  expect(card().getByText(refusal)).toBeOnTheScreen()
  expect(card().getByText('Добавлено: 2')).toBeOnTheScreen()
  api.decide = decide
  await tap('undo-proposal')
  await settled()
  expect(card().queryByText(refusal)).toBeNull()
  expect(apply()).toHaveAccessibleName('Добавить 2')
})

test('«Не надо» and the next message leave everything as it was', async () => {
  await openCard()
  const { reply: answer } = serviceOf(a.id).last()
  await tap('decline-proposal')
  await settled()
  expect(card().getByText('Ничего не изменилось')).toBeOnTheScreen()
  expect(card().queryByRole('button')).toBeNull()
  expect(results()).toMatchObject([{ output: { status: 'cancelled', closed_by_message: false } }])
  await play('decided', 1, Infinity, answer)

  // The recorded calls have the same id each time.
  serviceOf(a.id).functions.decisions.clear()
  await ask(asked)
  await play('proposal', 1)
  await ask('Что я не успел на этой неделе?')
  const last = within(screen.getAllByTestId('proposal').at(-1)!)
  expect(last.getByText('Закрыто новым сообщением. Ничего не изменилось')).toBeOnTheScreen()
  expect(last.queryByRole('button')).toBeNull()
})

test('a decision without a network is told after a restart, once there is one', async () => {
  await openCard()
  const { reply } = serviceOf(a.id).last()
  const service = serviceOf(a.id)
  await act(async () => goOnline(false))
  await tap('apply-proposal')
  await settled()
  expect(card().getByText('Добавлено: 3')).toBeOnTheScreen()
  const { length } = service.connections
  await restartApp()
  await settled()
  const { messages, last_reply: lastReply } = recording('proposal', reply, 'message', reply).chat
  service.stores({ kind: 'read', chat: { messages, lastReply } })
  await tap('nav-assistant')
  await settled()
  expect(card().getByText('Добавлено: 3')).toBeOnTheScreen()
  expect(service.connections).toHaveLength(length)
  await act(async () => goOnline(true))
  await settled()
  expect(service.connections).toHaveLength(length + 1)
  expect(results()).toMatchObject([{ output: { status: 'applied', tasks: [{}, {}, {}] } }])
  await send({ kind: 'open' })
  expect(decided()).toHaveLength(1)
})

test('without the consent a card is only read', async () => {
  await openCard()
  const { account } = serviceOf(a.id)
  account.access = { ...account.access, state: 'off' }
  await act(async () => goTo('background'))
  await act(async () => goTo('active'))
  await settled()
  await tap('open-past-chat')
  expect(rowOf(0).getByText('Сходить к врачу')).toBeOnTheScreen()
  expect(card().queryByRole('button')).toBeNull()
  expect(card().getByText('Ничего не изменилось')).toBeOnTheScreen()
})

test('a card that is out of date applies nothing until «Обновить»', async () => {
  let work = 25
  proposes('propose_settings', () => ({
    ...{ kind: 'settings', values: { work: 30 }, before: { work } },
  }))
  await openChat()
  await ask(recording('settings').asked)
  await play('settings', 1)
  serviceOf(a.id).functions.goesStale()
  work = 20
  expect(apply()).toHaveAccessibleName('Изменить')
  await tap('apply-proposal')
  await settled()
  expect(card().getByText('Настройки уже изменились')).toBeOnTheScreen()
  expect(screen.queryByTestId('apply-proposal')).toBeNull()
  await tap('refresh-proposal')
  await settled()
  await tap('apply-proposal')
  await settled()
  expect(card().getByText('Изменено')).toBeOnTheScreen()
})
