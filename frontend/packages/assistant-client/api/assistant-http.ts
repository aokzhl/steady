import createClient from 'openapi-fetch'
import type { components, paths } from '@steady/native-session/assistant'
import type { Access, AskedReply, Limit, PastChat, StoredChat } from '@steady/stores/assistant-api'
import { createParser } from 'eventsource-parser'
import { z } from 'zod'

const storedChat = z.object({
  // The package `ai` reads the parts; main hands them on as they are.
  messages: z.array(
    z.looseObject({
      id: z.string(),
      role: z.enum(['system', 'user', 'assistant']),
      parts: z.array(z.looseObject({ type: z.string() })),
    }),
  ),
  last_reply: z.object({
    id: z.uuid(),
    status: z.enum(['running', 'completed', 'stopped', 'interrupted']),
  }),
})

const access = z.object({
  in_beta: z.boolean(),
  consent_given: z.boolean(),
  consent: z.object({
    ...{ version: z.string(), purpose: z.string(), sent: z.string() },
    ...{ recipients_note: z.string(), changes: z.string(), summary: z.string() },
  }),
})
const pastChats = z.object({
  chats: z.array(z.object({ id: z.uuid(), title: z.string(), last_message_at: z.iso.datetime() })),
})

const usedUp = z.object({
  detail: z.enum(['daily_messages', 'monthly_budget']),
  answers_again_at: z.iso.datetime(),
})

/** What the service answered: the data, or the status it refused with; `unreadable` is not of its contract. */
export type Answer<T> = { data: T } | { refused: number | 'unreadable'; limit?: Limit }

/**
 * The `fetch` of the platform. It gives the body in parts as they come, heeds the signal of the request and refuses
 * a redirect: that would carry the token to another address. The `Request` of a phone does not keep `redirect`.
 */
export type Fetch = (request: Request) => Promise<Response>

/** The routes of the service, each for a token of the account. Without a network they throw. */
export function createAssistantHttp(baseUrl: string, fetch: Fetch) {
  const http = createClient<paths>({
    baseUrl,
    redirect: 'error',
    fetch,
  })
  const authorized = (token: string) => ({ Authorization: 'Bearer ' + token })
  const accessOf = (response: Response, data: unknown): Answer<Access> => {
    if (!response.ok) return { refused: response.status }
    const parsed = access.safeParse(data)
    if (!parsed.success) return { refused: 'unreadable' }
    const { in_beta: isInBeta, consent_given: isGiven, consent } = parsed.data
    const { recipients_note: recipientsNote, ...text } = consent
    return {
      data: {
        state: !isInBeta ? 'closed' : isGiven ? 'on' : 'off',
        consent: { ...text, recipientsNote },
      },
    }
  }
  /** Of a request with nothing to read in its answer. */
  const doneOf = (response: Response): Answer<null> =>
    response.ok ? { data: null } : { refused: response.status }
  return {
    async readAccess(token: string) {
      const { data, response } = await http.GET('/access', {
        headers: authorized(token),
        signal: AbortSignal.timeout(20_000),
      })
      return accessOf(response, data)
    },
    async giveConsent(token: string, version: string) {
      const { data, response } = await http.PUT('/consent', {
        ...{ headers: authorized(token), body: { version } },
        signal: AbortSignal.timeout(20_000),
      })
      return accessOf(response, data)
    },
    async withdrawConsent(token: string, deleteChats: boolean) {
      const { response } = await http.DELETE('/consent', {
        params: { query: { delete_chats: deleteChats } },
        headers: authorized(token),
        // It waits for the replies that are being written to end.
        signal: AbortSignal.timeout(20_000),
      })
      return doneOf(response)
    },
    async listChats(token: string): Promise<Answer<PastChat[]>> {
      const { data, response } = await http.GET('/chats', {
        headers: authorized(token),
        signal: AbortSignal.timeout(20_000),
      })
      if (!response.ok) return { refused: response.status }
      const parsed = pastChats.safeParse(data)
      if (!parsed.success) return { refused: 'unreadable' }
      return {
        data: parsed.data.chats.map(({ last_message_at: lastMessageAt, ...chat }) => ({
          ...{ ...chat, lastMessageAt },
        })),
      }
    },
    async deleteChat(token: string, chat: string) {
      const { response } = await http.DELETE('/chats/{chat_id}', {
        params: { path: { chat_id: chat } },
        headers: authorized(token),
        signal: AbortSignal.timeout(20_000),
      })
      return doneOf(response)
    },
    async readChat(token: string, chat: string): Promise<Answer<StoredChat>> {
      const { data, response } = await http.GET('/chats/{chat_id}', {
        params: { path: { chat_id: chat } },
        headers: authorized(token),
        signal: AbortSignal.timeout(20_000),
      })
      if (!response.ok) return { refused: response.status }
      const parsed = storedChat.safeParse(data)
      if (!parsed.success) return { refused: 'unreadable' }
      const { messages, last_reply: lastReply } = parsed.data
      return { data: { messages: messages as unknown as StoredChat['messages'], lastReply } }
    },
    async startReply(
      token: string,
      chat: string,
      { id, message, results }: AskedReply,
      context: components['schemas']['ClientContext'],
      signal: AbortSignal,
    ) {
      const given = results?.map(({ call, ...result }) => ({ tool_call_id: call, ...result }))
      const { data, error, response } = await http.POST('/chats/{chat_id}/replies', {
        params: { path: { chat_id: chat } },
        headers: authorized(token),
        body: {
          ...{ id, context, ...(message && { message }) },
          // What a function gives is JSON, which the contract cannot say of an unknown value.
          ...(given && { tool_results: given as components['schemas']['ToolResult'][] }),
        },
        ...{ parseAs: 'stream', signal },
      })
      // A 429 of anything before the service says nothing of a limit.
      const limit = response.status === 429 ? usedUp.safeParse(error).data : undefined
      if (limit) {
        const of = limit.detail === 'daily_messages' ? 'day' : 'month'
        return { refused: 429, limit: { of, until: limit.answers_again_at } } as const
      }
      return streamOf(response, data)
    },
    async followReply(
      token: string,
      chat: string,
      reply: string,
      after: number,
      signal: AbortSignal,
    ) {
      const { data, response } = await http.GET('/chats/{chat_id}/replies/{reply_id}/events', {
        params: { path: { chat_id: chat, reply_id: reply }, query: { after } },
        headers: authorized(token),
        ...{ parseAs: 'stream', signal },
      })
      return streamOf(response, data)
    },
    async stopReply(token: string, chat: string, reply: string): Promise<Answer<null>> {
      const { response } = await http.POST('/chats/{chat_id}/replies/{reply_id}/stop', {
        params: { path: { chat_id: chat, reply_id: reply } },
        headers: authorized(token),
        signal: AbortSignal.timeout(10_000),
      })
      return doneOf(response)
    },
  }
}

type Bytes = ReadableStream<Uint8Array>

function streamOf(response: Response, data: unknown): Answer<Bytes> {
  if (!response.ok) return { refused: response.status }
  return { data: data as Bytes }
}

/** Reads numbered events to the end of the connection; `onHeard` tells of every byte, also of a ping. */
export async function readEvents(
  bytes: Bytes,
  onEvent: (number: number, data: string) => void,
  onHeard: () => void,
) {
  const decoder = new TextDecoder()
  const parser = createParser({ onEvent: ({ id, data }) => onEvent(Number(id), data) })
  for await (const part of bytes) {
    onHeard()
    parser.feed(decoder.decode(part, { stream: true }))
  }
}
