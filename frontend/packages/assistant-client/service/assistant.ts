import type {
  Answered,
  AskedReply,
  ChatReading,
  FunctionCall,
  ProposalDecision,
  Refusal,
  ReplyUpdate,
} from '@steady/stores/assistant-api'
import { httpsBase } from '@steady/native-session'
import { createAssistantHttp, readEvents, type Answer, type Fetch } from '../api/assistant-http.ts'
import { decide, keepTold, openCall, type FunctionSpace } from './functions.ts'
import { replyContext } from './reply-context.ts'

type AssistantSession = {
  /** Whose the scope is; throws for one that is no longer current. */
  taskOwner(scope: unknown): string
  /** A token of the signed-in account for the Assistant; null when its session is closed. */
  issueAssistantToken(): Promise<{ token: string; expires_in: number } | null>
}

type AssistantProps = {
  /** Null when this build does not know where the Assistant is. */
  origin: string | null
  session: AssistantSession
  /** The tasks of an account, for the functions of the model. */
  space: (owner: string) => FunctionSpace
  fetch: Fetch
}

/** The service pings every 15 s: a connection silent for longer is dead, as after the Mac slept. */
const longestSilence = 40_000
/** How long before its end a token is no longer used. */
const tokenReserve = 30_000

const refusals: Record<number, Refusal> = {
  ...{ 403: 'access', 404: 'unknown', 409: 'conflict', 410: 'gone' },
}

function refusalOf(
  status: number | 'unreadable',
): Extract<ReplyUpdate, { kind: 'lost' | 'refused' }> {
  if (status === 'unreadable') return { kind: 'refused', reason: 'failed' }
  // A fresh token was refused: the service does not know the keys of sso yet.
  if (status >= 500 || status === 401 || status === 408 || status === 429) return { kind: 'lost' }
  return { kind: 'refused', reason: refusals[status] ?? 'failed' }
}

type AssistantHttp = ReturnType<typeof createAssistantHttp>
export type Assistant = ReturnType<typeof createAssistant>

/**
 * The network of the chat with the Assistant and the functions of the model: it holds the token, which the window
 * never sees, and hands on the events of a reply as they come. Every call is of the scope of an account, as the ones
 * of its tasks.
 */
export function createAssistant({ origin, session, space, fetch }: AssistantProps) {
  let kept: { scope: unknown; token: string; until: number } | null = null

  function assertAccount(scope: unknown) {
    if (origin === null) throw new Error('Адрес Ассистента неизвестен.')
    if (session.taskOwner(scope) === 'guest') throw new Error('Ассистент доступен в аккаунте.')
    return createAssistantHttp(httpsBase(origin), fetch)
  }

  function spaceOf(scope: unknown) {
    const owner = session.taskOwner(scope)
    if (owner === 'guest') throw new Error('Ассистент доступен в аккаунте.')
    return space(owner)
  }

  async function tokenFor(scope: unknown) {
    if (kept && kept.scope === scope && Date.now() < kept.until) return kept.token
    const issued = await session.issueAssistantToken()
    // The account may have changed meanwhile, and the token would be of the other one.
    session.taskOwner(scope)
    kept = issued && {
      ...{ scope, token: issued.token },
      until: Date.now() + issued.expires_in * 1000 - tokenReserve,
    }
    return issued?.token ?? null
  }

  /** Asks with the token of the scope, once more with a new one if it is refused; null without a session. */
  async function authorized<T>(scope: unknown, ask: (token: string) => Promise<Answer<T>>) {
    for (let isFresh = false; ; isFresh = true) {
      const token = await tokenFor(scope)
      if (token === null) return null
      const answer = await ask(token)
      if (isFresh || !('refused' in answer) || answer.refused !== 401) return answer
      if (kept?.token === token) kept = null
    }
  }

  /** Asks for something that is no reply. The scope has to be the same after the answer. */
  async function answered<T>(
    scope: unknown,
    ask: (http: AssistantHttp, token: string) => Promise<Answer<T>>,
  ): Promise<Answered<T>> {
    const http = assertAccount(scope)
    let answer
    try {
      answer = await authorized(scope, (token) => ask(http, token))
    } catch {
      return { kind: 'lost' }
    } finally {
      session.taskOwner(scope)
    }
    if (answer === null) return { kind: 'refused', reason: 'signIn' }
    return 'data' in answer ? { kind: 'read', value: answer.data } : refusalOf(answer.refused)
  }

  /** Listens to one connection until it is over or the returned function is called. */
  function listen(
    scope: unknown,
    connect: (token: string, signal: AbortSignal) => Promise<Answer<ReadableStream<Uint8Array>>>,
    listener: (update: ReplyUpdate) => void,
  ) {
    const connection = new AbortController()
    let silence: ReturnType<typeof setTimeout> | undefined
    const heard = () => {
      clearTimeout(silence)
      silence = setTimeout(() => connection.abort(), longestSilence)
    }
    let isLeft = false
    const tell = (update: ReplyUpdate) => {
      if (isLeft) return
      try {
        session.taskOwner(scope)
      } catch {
        return leave()
      }
      listener(update)
    }
    function leave() {
      isLeft = true
      clearTimeout(silence)
      connection.abort()
    }
    async function read(): Promise<ReplyUpdate> {
      const answer = await authorized(scope, (token) => connect(token, connection.signal))
      if (answer === null) return { kind: 'refused', reason: 'signIn' }
      if ('refused' in answer) {
        if (answer.limit) return { kind: 'limited', limit: answer.limit }
        return refusalOf(answer.refused)
      }
      tell({ kind: 'open' })
      await readEvents(answer.data, (number, data) => tell({ kind: 'event', number, data }), heard)
      return { kind: 'lost' }
    }
    heard()
    void read()
      .catch((): ReplyUpdate => ({ kind: 'lost' }))
      .then((end) => {
        clearTimeout(silence)
        tell(end)
      })
    return leave
  }

  return {
    isThere: origin !== null,
    readAccess: (scope: unknown) => answered(scope, (http, token) => http.readAccess(token)),
    giveConsent: (scope: unknown, version: string) =>
      answered(scope, (http, token) => http.giveConsent(token, version)),
    withdrawConsent: (scope: unknown, deleteChats: boolean) =>
      answered(scope, (http, token) => http.withdrawConsent(token, deleteChats)),
    listChats: (scope: unknown) => answered(scope, (http, token) => http.listChats(token)),
    deleteChat: (scope: unknown, chat: string) =>
      answered(scope, (http, token) => http.deleteChat(token, chat)),
    async readChat(scope: unknown, chat: string): Promise<ChatReading> {
      const answer = await answered(scope, (http, token) => http.readChat(token, chat))
      if (answer.kind === 'read') return { kind: 'read', chat: answer.value }
      const isUnknown = answer.kind === 'refused' && answer.reason === 'unknown'
      return isUnknown ? { kind: 'read', chat: null } : answer
    },
    startReply(
      scope: unknown,
      chat: string,
      asked: AskedReply,
      listener: (update: ReplyUpdate) => void,
    ) {
      const http = assertAccount(scope)
      const start = async (token: string, signal: AbortSignal) =>
        http.startReply(
          token,
          chat,
          asked,
          await replyContext(spaceOf(scope), asked.seen ?? null),
          signal,
        )
      return listen(scope, start, listener)
    },
    openCalls(scope: unknown, calls: readonly FunctionCall[]) {
      const open = spaceOf(scope)
      return Promise.all(calls.map((call) => openCall(open, call)))
    },
    decide: async (scope: unknown, call: FunctionCall, decision: ProposalDecision) =>
      decide(spaceOf(scope), call, decision),
    keepTold: async (scope: unknown, call: FunctionCall, version: number) =>
      keepTold(spaceOf(scope), call, version),
    followReply(
      scope: unknown,
      chat: string,
      reply: string,
      after: number,
      listener: (update: ReplyUpdate) => void,
    ) {
      const http = assertAccount(scope)
      const follow = (token: string, signal: AbortSignal) =>
        http.followReply(token, chat, reply, after, signal)
      return listen(scope, follow, listener)
    },
    async stopReply(scope: unknown, chat: string, reply: string) {
      const http = assertAccount(scope)
      try {
        const answer = await authorized(scope, (token) => http.stopReply(token, chat, reply))
        if (answer === null) return false
        // A reply it does not know is nothing to stop.
        return 'data' in answer || refusalOf(answer.refused).kind === 'refused'
      } catch {
        return false
      }
    },
  }
}
