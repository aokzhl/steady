import type { AssistantApi } from '@steady/stores/assistant'
import {
  decideProposal,
  followReply,
  keepProposalTold,
  openCalls,
  readChat,
  startReply,
  stopReply,
} from '@/shared/api'

function watchOnline(listener: (isOnline: boolean) => void) {
  const tell = () => listener(navigator.onLine)
  tell()
  for (const type of ['online', 'offline']) window.addEventListener(type, tell)
  return () => {
    for (const type of ['online', 'offline']) window.removeEventListener(type, tell)
  }
}

/** The Assistant of the account of `scope` in main. A scope that is no longer current is a lost connection. */
export const chatApi = (scope: string): AssistantApi => ({
  readChat: (chat) => readChat(scope, chat).catch(() => ({ kind: 'lost' })),
  startReply: (chat, asked, listener) => startReply(scope, chat, asked, listener),
  followReply: (chat, reply, after, listener) => followReply(scope, chat, reply, after, listener),
  stopReply: (chat, reply) => stopReply(scope, chat, reply).catch(() => false),
  openCalls: (calls) => openCalls(scope, calls),
  decide: (call, decision) => decideProposal(scope, call, decision),
  keepTold: (call, version) => keepProposalTold(scope, call, version),
  watchOnline,
})
