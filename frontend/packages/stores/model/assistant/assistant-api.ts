import type { UIMessage } from 'ai/ui'

/** The longest message the service takes, in characters. */
export const longestMessage = 20_000

/** How a reply ended without all it had to say. */
export type ReplyEnding = 'stopped' | 'interrupted'

/**
 * Why the service gives no reply: the chat has gone on without this device (`conflict`), the events are deleted
 * a day after the reply (`gone`), there is no such reply (`unknown`) or the session of the account is closed.
 */
export type Refusal = 'conflict' | 'gone' | 'unknown' | 'signIn' | 'failed'

/** What is used up: the messages of the person for the day or the money of the whole service for the month. */
export type Limit = {
  of: 'day' | 'month'
  /** When the Assistant answers again, in ISO 8601. */
  until: string
}

/** What a client asks: a message of the person. The results of functions will be asked with here too (#334). */
export type AskedReply = {
  /** Made up by the client: a repeated request with it gets the same reply. */
  id: string
  message: { id: string; text: string }
}

/** What comes over one connection of a reply. */
export type ReplyUpdate =
  /** The service has answered; the events follow. */
  | { kind: 'open' }
  /** An event under its number in the reply, from 1, as the service wrote it. */
  | { kind: 'event'; number: number; data: string }
  /** The connection is over, whether or not the reply is. */
  | { kind: 'lost' }
  | { kind: 'refused'; reason: Refusal }
  /** The service did not take the request. */
  | { kind: 'limited'; limit: Limit }

export type StoredChat = {
  messages: UIMessage[]
  lastReply: { id: string; status: 'running' | 'completed' | ReplyEnding }
}

export type ChatReading =
  /** Null for a chat the service does not know. */
  | { kind: 'read'; chat: StoredChat | null }
  | { kind: 'lost' }
  | { kind: 'refused'; reason: Refusal }

/** The service of the Assistant for one account. Each client gives its own, and nothing here rejects. */
export type AssistantApi = {
  readChat(chat: string): Promise<ChatReading>
  /** Asks for a reply and listens to it until the returned stop, which leaves the reply going on. */
  startReply(chat: string, asked: AskedReply, listener: (update: ReplyUpdate) => void): () => void
  /** Listens to the events of a reply after the number `after`. */
  followReply(
    chat: string,
    reply: string,
    after: number,
    listener: (update: ReplyUpdate) => void,
  ): () => void
  /** Ends a reply in the service; true once it has heard, also of a reply it does not know. */
  stopReply(chat: string, reply: string): Promise<boolean>
  /** Tells whether the device has a network, now and with every change. */
  watchOnline(listener: (isOnline: boolean) => void): () => void
}
