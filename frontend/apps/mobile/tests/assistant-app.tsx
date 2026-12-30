import { act, fireEvent, screen } from '@testing-library/react-native'
import { runInAction } from 'mobx'
import { accountStore } from '@/modules/account'
import { assistants, recording, serviceOf } from './fake-assistant'
import { fakeAppState, phone } from './fake-phone'
import { device } from './fake-task-space'
import { startApp, stopApp } from './task-page'

// How the tests of the Assistant open its chat and use it. A test file brings the mocks of the device itself.

export const a = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'a@example.test' }
export const b = { id: '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78', email: 'b@example.test' }

let tell: ReturnType<typeof fakeAppState>
/** The phone takes the app to the background or back. */
export const goTo = (state: Parameters<typeof tell>[0]) => tell(state)

/** A phone nobody has used yet; for `beforeEach`. */
export async function newPhone() {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  tell = fakeAppState()
  phone.reset()
  device.reset()
  assistants.reset()
  await accountStore.restore()
}
/** For `afterEach`. */
export async function leavePhone() {
  stopApp()
  await signIn(null)
  jest.useRealTimers()
}

export const signIn = (account: typeof a | null) =>
  act(async () =>
    runInAction(() => {
      accountStore.account = account
      accountStore.lapsed = null
    }),
  )
/** Lets the space open, and the streams and the package `ai` take in what has come. */
export const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 10; turn += 1) await jest.advanceTimersByTimeAsync(0)
  })
export const tap = (id: string) => act(async () => void fireEvent.press(screen.getByTestId(id)))
export const type = (text: string) =>
  act(async () => void fireEvent.changeText(screen.getByTestId('assistant-message'), text))
export const field = () => screen.getByTestId('assistant-message')
export const message = () => field().props.value as string
export const play = async (...told: Parameters<ReturnType<typeof serviceOf>['play']>) => {
  await act(async () => serviceOf(a.id).play(...told))
  await settled()
}
/** The service of A keeps the reply it has just given, which `name` has recorded, for whoever reads the chat. */
export function keeps(name: string) {
  const { asked, reply } = serviceOf(a.id).last()
  const { messages, last_reply: lastReply } = recording(name, reply, asked!.message!.id, reply).chat
  serviceOf(a.id).stores({ kind: 'read', chat: { messages, lastReply } })
}
export const send = (
  update: Parameters<ReturnType<ReturnType<typeof serviceOf>['last']>['send']>[0],
) => act(async () => serviceOf(a.id).last().send(update))
export const chatIsOpen = () => screen.queryByTestId('assistant') !== null

/** The app of the account A with the chat open. */
export async function openChat() {
  await signIn(a)
  await startApp()
  await settled()
  await tap('nav-assistant')
  await settled()
}
export async function ask(text: string) {
  await type(text)
  await tap('send-message')
  await settled()
}
