import { references } from '@steady/assistant-client'
import type { Answered, AssistantApi, ReplyUpdate } from '@steady/stores/assistant'
import { watchSpace } from '@/modules/task-space'
import { onReturn } from '@/shared/lib/app-return'
import { watchOnline } from '../api/network'
import { openAssistant } from './phone-assistant'

/** Asks anew when the app comes back before the answer: the one it waits for may never come. */
async function askedUntilBack<T>(ask: () => Promise<T>): Promise<T> {
  for (;;) {
    let unfollow = () => {}
    const returned = new Promise<null>((resolve) => {
      unfollow = onReturn(() => resolve(null))
    })
    try {
      const answer = await Promise.race([ask().then((value) => ({ value })), returned])
      if (answer) return answer.value
    } finally {
      unfollow()
    }
  }
}

type Listen = (listener: (update: ReplyUpdate) => void) => () => void

/**
 * One connection of a reply. As the app comes back from the background the connection is over, whatever the
 * system tells of it: the next one, which the stores open at once, goes on after the last number.
 */
function listen(connect: Listen, listener: (update: ReplyUpdate) => void) {
  let unfollow = () => {}
  const end = (update: ReplyUpdate) => {
    unfollow()
    listener(update)
  }
  let stop = () => {}
  try {
    stop = connect((update) =>
      update.kind === 'open' || update.kind === 'event' ? listener(update) : end(update),
    )
  } catch {
    // The account has gone, and the chat goes with it.
    void Promise.resolve().then(() => listener({ kind: 'lost' }))
    return () => {}
  }
  unfollow = onReturn(() => {
    stop()
    end({ kind: 'lost' })
  })
  return () => {
    unfollow()
    stop()
  }
}

const asked = <T>(ask: () => Promise<Answered<T>>): Promise<Answered<T>> =>
  askedUntilBack(ask).catch(() => ({ kind: 'lost' }))

/** The Assistant of `account`, as the stores ask it, for one sign-in: its token lasts no longer. */
export function assistantApi(account: string): AssistantApi {
  const service = openAssistant(account)
  return {
    readAccess: () => asked(() => service.readAccess(account)),
    giveConsent: (version) => asked(() => service.giveConsent(account, version)),
    withdrawConsent: (deleteChats) => asked(() => service.withdrawConsent(account, deleteChats)),
    listChats: () => asked(() => service.listChats(account)),
    deleteChat: (chat) => asked(() => service.deleteChat(account, chat)),
    readChat: (chat) =>
      askedUntilBack(() => service.readChat(account, chat)).catch(() => ({ kind: 'lost' })),
    startReply: (chat, request, listener) =>
      listen((tell) => service.startReply(account, chat, request, tell), listener),
    followReply: (chat, reply, after, listener) =>
      listen((tell) => service.followReply(account, chat, reply, after, tell), listener),
    stopReply: (chat, reply) =>
      askedUntilBack(() => service.stopReply(account, chat, reply)).catch(() => false),
    openCalls: async (calls) => service.openCalls(account, calls),
    decide: (call, decision) => service.decide(account, call, decision),
    keepTold: (call, version) => service.keepTold(account, call, version),
    watchTasks: (named, listener) =>
      watchSpace(
        account,
        (space, onError) => space.watchTasks(references.parse(named), listener, onError),
        () => listener(null),
      ),
    watchOnline,
  }
}
