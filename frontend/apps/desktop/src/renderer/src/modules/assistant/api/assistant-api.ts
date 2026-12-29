import type { Answered, AssistantApi } from '@steady/stores/assistant'
import {
  decideProposal,
  deleteChat,
  followReply,
  giveConsent,
  keepProposalTold,
  listChats,
  openCalls,
  readAccess,
  readChat,
  startReply,
  stopReply,
  watchReferred,
  withdrawConsent,
} from '@/shared/api'

function watchOnline(listener: (isOnline: boolean) => void) {
  const tell = () => listener(navigator.onLine)
  tell()
  for (const type of ['online', 'offline']) window.addEventListener(type, tell)
  return () => {
    for (const type of ['online', 'offline']) window.removeEventListener(type, tell)
  }
}

const orLost = <T>(answer: Promise<Answered<T>>): Promise<Answered<T>> =>
  answer.catch(() => ({ kind: 'lost' }))

/** The Assistant of the account of `scope` in main. A scope that is no longer current is a lost connection. */
export const assistantApi = (scope: string): AssistantApi => ({
  readAccess: () => orLost(readAccess(scope)),
  giveConsent: (version) => orLost(giveConsent(scope, version)),
  withdrawConsent: (deleteChats) => orLost(withdrawConsent(scope, deleteChats)),
  listChats: () => orLost(listChats(scope)),
  deleteChat: (chat) => orLost(deleteChat(scope, chat)),
  readChat: (chat) => readChat(scope, chat).catch(() => ({ kind: 'lost' })),
  startReply: (chat, asked, listener) => startReply(scope, chat, asked, listener),
  followReply: (chat, reply, after, listener) => followReply(scope, chat, reply, after, listener),
  stopReply: (chat, reply) => stopReply(scope, chat, reply).catch(() => false),
  openCalls: (calls) => openCalls(scope, calls),
  decide: (call, decision) => decideProposal(scope, call, decision),
  keepTold: (call, version) => keepProposalTold(scope, call, version),
  watchTasks: (references, listener) => watchReferred(scope, references, listener),
  watchOnline,
})
