import { AbstractChat, type ChatInit, type ChatTransport, type UIMessage } from 'ai/ui'
import { action, computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import type { AssistantApi, ReplyEnding, StoredChat } from './assistant-api.ts'
import { ChatMessages } from './chat-messages.ts'
import { ReplyFeed, ReplyRefused } from './reply-feed.ts'
import { Retry } from './retry.ts'

type AssistantChatProps = {
  api: AssistantApi
  /** The chat the account left open on this device; null before its first message. */
  chat: string | null
  /** Keeps the id of the open chat for the next start. */
  remember: (chat: string) => void
  /** A new UUID. */
  newId: () => string
}

/** What the Assistant does now. The functions it calls will name what they do here (#337). */
export type Activity = 'thinking' | 'writing' | 'reconnecting' | 'stopping'
/** Why no message can be sent. */
export type Blocked = 'offline' | 'signIn' | 'unreachable'

/** A message of the person with what the Assistant has answered to it so far. */
export type Turn = {
  asked: UIMessage
  answer: UIMessage | null
  /** Null for a reply that is whole or still written. */
  ending: ReplyEnding | null
}

/** The chat of the package `ai`, which the constructor of it leaves abstract. */
class Assembler extends AbstractChat<UIMessage> {
  constructor(init: ChatInit<UIMessage> & { state: ChatMessages }) {
    super(init)
  }
}

const textOf = (message: UIMessage) =>
  message.parts.map((part) => (part.type === 'text' ? part.text : '')).join('')

const lastAsked = (messages: readonly UIMessage[]) =>
  messages.filter(({ role }) => role === 'user').at(-1)

/**
 * The open chat of an account with the Assistant. The service keeps the messages and writes each reply to its
 * end, whether or not anybody listens; the package `ai` puts the messages together from its events. One for
 * the open space, so a reply and the draft outlive the panel that shows them.
 */
export class AssistantChat {
  /** What is typed and not sent. */
  draft = ''
  private reading: 'not yet' | 'reading' | 'lost' | 'read' = 'not yet'
  private isOnline = true
  private isSignInNeeded = false
  /** «Стоп» was pressed and the reply is not over. */
  private isStopping = false
  /** The reply that is written now. */
  private feed: ReplyFeed | null = null
  /** How the replies that are not whole ended, by the messages they answer. */
  private readonly endings = observable.map<string, ReplyEnding>()
  private id: string | null
  private readonly messages = new ChatMessages()
  private readonly assembler: Assembler
  private readonly props: AssistantChatProps
  private readonly retryReading = new Retry()
  private readonly retryStop = new Retry()

  constructor(props: AssistantChatProps) {
    this.props = props
    this.id = props.chat
    const listen = (feed: ReplyFeed, signal: AbortSignal | undefined) => {
      runInAction(() => (this.feed = feed))
      return feed.open(signal)
    }
    const transport: ChatTransport<UIMessage> = {
      // The service has the history, so only what is new goes to it: the last message. The results of the
      // functions the reply has asked for are at the end of it instead once there are functions (#334).
      sendMessages: async ({ messages, abortSignal }) => {
        const { id, ...asked } = messages.at(-1)!
        const message = { id, text: textOf({ id, ...asked }) }
        const reply = this.props.newId()
        return listen(this.createFeed(reply, { id: reply, message }), abortSignal)
      },
      reconnectToStream: async ({ abortSignal }) => this.feed && listen(this.feed, abortSignal),
    }
    this.assembler = new Assembler({
      ...{ transport, state: this.messages, generateId: props.newId },
      onFinish: ({ isAbort, isError }) => this.finish(isAbort, isError),
    })
    makeObservable<
      this,
      'reading' | 'isOnline' | 'isSignInNeeded' | 'isStopping' | 'feed' | 'finish' | 'show'
    >(this, {
      ...{ draft: observable, reading: observable, isOnline: observable },
      ...{ isSignInNeeded: observable, isStopping: observable, feed: observableRef },
      ...{ isReplying: computed, activity: computed, blocked: computed, isReady: computed },
      ...{
        canSend: computed,
        isEmpty: computed,
        turns: computed,
        type: action,
        finish: action,
        show: action,
      },
    })
  }

  get turns(): Turn[] {
    const turns: Turn[] = []
    for (const message of this.messages.messages) {
      const last = turns.at(-1)
      if (message.role === 'user')
        turns.push({ asked: message, answer: null, ending: this.endings.get(message.id) ?? null })
      else if (last) last.answer = message
    }
    return turns
  }
  /** Whether the chat is known to have no messages. */
  get isEmpty() {
    return this.reading === 'read' && this.messages.messages.length === 0
  }
  get isReplying() {
    return this.messages.status === 'submitted' || this.messages.status === 'streaming'
  }
  /** Null while it does nothing. */
  get activity(): Activity | null {
    if (!this.isReplying) return null
    if (this.isStopping) return 'stopping'
    if (this.feed?.isLost) return 'reconnecting'
    return this.messages.status === 'submitted' ? 'thinking' : 'writing'
  }
  get blocked(): Blocked | null {
    if (!this.isOnline) return 'offline'
    if (this.isSignInNeeded) return 'signIn'
    return this.reading === 'lost' ? 'unreachable' : null
  }
  /** Whether a message can be sent, if there is one. */
  get isReady() {
    return this.blocked === null && this.reading === 'read' && !this.isReplying
  }
  get canSend() {
    return this.isReady && this.draft.trim() !== ''
  }

  /** Follows the network until the returned stop, which leaves the reply to the service. */
  start() {
    const unwatch = this.props.api.watchOnline((isOnline) => {
      runInAction(() => (this.isOnline = isOnline))
      if (!isOnline) return
      this.retryReading.now()
      this.feed?.connectNow()
    })
    return () => {
      unwatch()
      this.retryReading.cancel()
      this.retryStop.cancel()
      void this.assembler.stop()
    }
  }

  /** Reads the chat the account left open, once. */
  readonly open = async () => {
    if (this.reading !== 'not yet') return
    await this.read()
  }

  readonly type = (draft: string) => {
    this.draft = draft
  }

  /** Sends the draft, or `text` in place of it, as an example is. */
  readonly send = (text?: string) => {
    const message = (text ?? this.draft).trim()
    if (!this.isReady || message === '') return
    if (text === undefined) this.type('')
    if (this.id === null) {
      this.id = this.props.newId()
      this.props.remember(this.id)
    }
    const id = this.props.newId()
    void this.assembler.sendMessage({
      ...{ id, role: 'user', parts: [{ type: 'text', text: message }] },
    })
  }

  /** Asks for the last reply anew after it was stopped or broke off: the same message under another reply. */
  readonly retry = () => {
    const last = this.turns.at(-1)
    if (!this.isReady || !last?.ending) return
    runInAction(() => this.endings.delete(last.asked.id))
    void this.assembler.regenerate()
  }

  /** «Стоп»: the service ends the reply, and the last events of it tell so. */
  readonly stop = () => {
    if (!this.isReplying || this.isStopping) return
    runInAction(() => (this.isStopping = true))
    this.askToStop()
  }

  private askToStop() {
    const { feed, id } = this
    if (!this.isStopping || !feed || id === null) return
    if (!feed.hasBegun) {
      // Until its first event the service may not know the reply. Without a connection the message may
      // never have left, so it ends here; if it has, the next one gets a conflict and reads the chat.
      if (feed.isLost) void this.assembler.stop()
      return
    }
    // The connection that is back asks again.
    if (feed.isLost) return
    void this.props.api.stopReply(id, feed.reply).then((isDone) => {
      if (!isDone && this.feed === feed) this.retryStop.later(() => this.askToStop())
    })
  }

  private createFeed(reply: string, asked: ConstructorParameters<typeof ReplyFeed>[0]['asked']) {
    const { api } = this.props
    return new ReplyFeed({
      ...{ api, chat: this.id!, reply, asked },
      onChange: () => this.askToStop(),
    })
  }

  /** The reply is over, or nobody listens to it here any more. */
  private finish(isAbort: boolean, isError: boolean) {
    const { feed, isStopping } = this
    const { error } = this.messages
    const asked = lastAsked(this.messages.messages)
    this.feed = null
    this.isStopping = false
    this.retryStop.cancel()
    if (!feed || !asked) return
    if (isAbort) {
      if (isStopping) this.endings.set(asked.id, 'stopped')
      return
    }
    if (feed.wasStopped) this.endings.set(asked.id, 'stopped')
    if (!isError) return
    const reason = error instanceof ReplyRefused ? error.reason : null
    // The service knows more about the chat than this device.
    if (reason === 'conflict' || reason === 'gone' || reason === 'unknown')
      return void this.read(asked)
    this.isSignInNeeded = reason === 'signIn'
    this.endings.set(asked.id, 'interrupted')
  }

  /** Shows the chat as the service keeps it. `asked` is a message it may not have taken. */
  private async read(asked?: UIMessage): Promise<void> {
    const { id } = this
    runInAction(() => (this.reading = id === null ? 'read' : 'reading'))
    if (id === null) return
    const answer = await this.props.api.readChat(id)
    if (answer.kind === 'read') {
      this.retryReading.worked()
      return this.show(answer.chat, asked)
    }
    runInAction(() => {
      this.reading = 'lost'
      this.isSignInNeeded = answer.kind === 'refused' && answer.reason === 'signIn'
    })
    this.retryReading.later(() => void this.read(asked))
  }

  private show(chat: StoredChat | null, asked?: UIMessage) {
    const messages = chat?.messages ?? []
    this.reading = 'read'
    this.messages.messages = messages
    this.endings.clear()
    // The words of the person are not lost, wherever the chat has gone.
    if (asked && this.draft === '' && !messages.some(({ id }) => id === asked.id))
      this.draft = textOf(asked)
    if (!chat) return
    const { id, status } = chat.lastReply
    const last = lastAsked(messages)
    if (last && (status === 'stopped' || status === 'interrupted'))
      this.endings.set(last.id, status)
    if (status !== 'running') return
    this.feed = this.createFeed(id, null)
    void this.assembler.resumeStream()
  }
}
