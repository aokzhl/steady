import { AbstractChat, type ChatInit, type ChatTransport, type UIMessage } from 'ai/ui'
import {
  action,
  computed,
  computedStruct,
  makeObservable,
  observable,
  observableRef,
  reaction,
  runInAction,
} from 'mobx'
import {
  mostResults,
  type AskedReply,
  type AskedScreen,
  type AssistantApi,
  type CallResult,
  type Limit,
  type ReadNote,
  type ReplyEnding,
  type Seen,
  type StoredChat,
} from './assistant-api.ts'
import { ChatMessages } from './chat-messages.ts'
import {
  callsOf,
  hasWordsSinceResults,
  isOfService,
  lastCall,
  upToResults,
  withResults,
} from './function-calls.ts'
import { OpenedCalls } from './opened-calls.ts'
import type { Proposal } from './proposal.ts'
import { ReplyFeed, ReplyLimited, ReplyRefused } from './reply-feed.ts'
import { Retry } from './retry.ts'
import type { SeenContext } from './seen-context.ts'

type AssistantChatProps = {
  api: AssistantApi
  /** The chat the account left open on this device; null before its first message. */
  chat: string | null
  /** What was typed before in another sign-in of the same account. */
  draft?: string
  /** A message that was sent before the app was ended, if nobody knows whether the service took it. */
  unsent?: UnsentMessage | null
  /** What was used up when the account left another chat. */
  limit?: Limit | null
  /** Whether the account may send anything to the Assistant; without it the chat can only be read. */
  isAllowed: () => boolean
  /** The service has refused a request, because the account may not send any. */
  onDenied: () => void
  /** Keeps the id of the open chat for the next start; null when the service does not have it any more. */
  remember: (chat: string | null) => void
  /** What the user has open, for the messages. */
  context: SeenContext
  /** Opens a screen the user has asked for. */
  openScreen: (screen: AskedScreen) => void
  /** A new UUID. */
  newId: () => string
}

/** What the Assistant does now; see also `AssistantChat.calling`. */
export type Activity = 'thinking' | 'writing' | 'reconnecting' | 'stopping'
/** Why no message can be sent. */
export type Blocked = 'offline' | 'signIn' | 'limit' | 'unreachable'

/** A message that was sent, under its id, and that the service has not been heard to take. */
export type UnsentMessage = { id: string; text: string }

/** A message of the person with what the Assistant has answered to it so far. */
export type Turn = {
  asked: UIMessage
  answer: UIMessage | null
  /** Null for a reply that is whole or still written. */
  ending: ReplyEnding | null
  /** Whether a Proposal of the answer is applied, so that something has changed. */
  isApplied: boolean
}

/** The chat of the package `ai`, which the constructor of it leaves abstract. */
class Assembler extends AbstractChat<UIMessage> {
  constructor(init: ChatInit<UIMessage> & { state: ChatMessages }) {
    super(init)
  }
}

const textOf = (message: UIMessage) =>
  message.parts.map((part) => (part.type === 'text' ? part.text : '')).join('')

const messageOf = ({ id, text }: UnsentMessage): UIMessage => ({
  ...{ id, role: 'user' },
  parts: [{ type: 'text', text }],
})

const lastAsked = (messages: readonly UIMessage[]) =>
  messages.filter(({ role }) => role === 'user').at(-1)

/**
 * The open chat of an account with the Assistant. The service keeps the messages and writes each reply to its
 * end, whether or not anybody listens; the package `ai` puts the messages together from its events. One for
 * the open space, so a reply and the draft outlive the panel that shows them.
 */
export class AssistantChat {
  /** What is typed and not sent. */
  draft: string
  private reading: 'not yet' | 'reading' | 'lost' | 'read' = 'not yet'
  private isOnline = true
  private isSignInNeeded = false
  /** What is used up; null when nothing is, or as long as the service has not told. */
  limit: Limit | null = null
  private limitTimer: ReturnType<typeof setTimeout> | undefined
  /** «Стоп» was pressed and the reply is not over. */
  private isStopping = false
  private unsent: UnsentMessage | null
  /** The functions the last reply has called are carried out, or the open cards are closed. */
  private isSettling = false
  private readonly calls: OpenedCalls
  /** The answer that was heard to its end here: what it asks to open is asked for now, not before a restart. */
  private heard: string | null = null
  /** What was open as the last message was sent: the reply to it goes on with the same. */
  private seen: Seen | null | undefined
  /** The same if this device has asked for it, not another one or an earlier run. */
  private askedHere: string | null = null
  /** The id of the last reply this device knows of. */
  private lastReply: string | null = null
  /** The reply that is written now. */
  private feed: ReplyFeed | null = null
  /** How the replies that are not whole ended, by the messages they answer. */
  private readonly endings = observable.map<string, ReplyEnding>()
  /** The id of the chat; null until its first message. */
  id: string | null
  private readonly messages = new ChatMessages()
  private readonly assembler: Assembler
  private readonly props: AssistantChatProps
  private readonly retryReading = new Retry()
  private readonly retryStop = new Retry()
  /** The window has closed it: what still comes changes nothing. */
  private isEnded = false

  constructor(props: AssistantChatProps) {
    this.props = props
    this.id = props.chat
    this.draft = props.draft ?? ''
    this.unsent = props.unsent ?? null
    this.calls = new OpenedCalls({ api: props.api, onDecided: () => void this.settle() })
    // The service has the history, so only what is new goes to it: `ask` has put that into the feed.
    const transport: ChatTransport<UIMessage> = {
      sendMessages: async ({ abortSignal }) => this.feed!.open(abortSignal),
      reconnectToStream: async ({ abortSignal }) => this.feed && this.feed.open(abortSignal),
    }
    this.assembler = new Assembler({
      ...{ transport, state: this.messages, generateId: props.newId },
      onFinish: ({ isAbort, isError }) => this.finish(isAbort, isError),
    })
    makeObservable<
      this,
      | 'reading'
      | 'isOnline'
      | 'isSignInNeeded'
      | 'unsent'
      | 'isStopping'
      | 'isSettling'
      | 'isCarryingOut'
      | 'feed'
      | 'finish'
      | 'show'
      | 'keepLimit'
    >(this, {
      ...{ draft: observable, reading: observable, isOnline: observable },
      ...{ isSignInNeeded: observable, isStopping: observable, feed: observableRef },
      ...{ isSettling: observable, limit: observableRef, id: observable, unsent: observableRef },
      leftover: computedStruct,
      isReadOnly: computed,
      ...{ isReplying: computed, activity: computed, blocked: computed, isReady: computed },
      ...{ calling: computed, isCarryingOut: computed },
      ...{
        canSend: computed,
        isEmpty: computed,
        turns: computed,
        type: action,
        finish: action,
        show: action,
        keepLimit: action,
      },
    })
  }

  get turns(): Turn[] {
    const turns: Turn[] = []
    for (const message of this.messages.messages) {
      const last = turns.at(-1)
      if (message.role === 'user')
        turns.push({
          ...{ asked: message, answer: null, isApplied: false },
          ending: this.endings.get(message.id) ?? null,
        })
      else if (last) {
        last.answer = message
        last.isApplied = this.calls.proposals.some(
          ({ call, status }) => call.message === message.id && status === 'applied',
        )
      }
    }
    return turns
  }
  /** The card of the call `call` in the message `message`; null for a call without one. */
  readonly proposal = (message: string, call: string): Proposal | null =>
    this.calls.proposal(message, call)
  /**
   * The card or the question of the call `call` in the message `message`; null for a call that shows none. One that
   * failed just now the model corrects; one from before a restart was shown then, and stays.
   */
  readonly shown = (message: string, call: string) =>
    message === this.heard && this.calls.isFailed(message, call)
      ? null
      : this.calls.shown(message, call)
  /** The tasks whose notes the model has read for the answer `message`: a stranger may have written in them. */
  readonly notesReadFor = (message: string): ReadNote[] => this.calls.notesIn(message)
  /** What the user has open and lets the Assistant see. */
  get context() {
    return this.props.context
  }
  /** Follows tasks a card shows, see `AssistantApi.watchTasks`. */
  get watchTasks() {
    return this.props.api.watchTasks
  }
  /** What would be lost with the app, for the next start: what is typed and the message that may not be taken. */
  get leftover(): { draft: string; unsent: UnsentMessage | null } {
    return { draft: this.draft, unsent: this.unsent }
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
    if (!this.isReplying) return this.isCarryingOut ? 'thinking' : null
    if (this.isStopping) return 'stopping'
    if (this.feed?.isLost) return 'reconnecting'
    // The reply begins before the model does.
    const last = this.messages.messages.at(-1)
    const part = last?.role === 'assistant' ? last.parts.at(-1) : undefined
    return part?.type === 'text' && part.text !== '' ? 'writing' : 'thinking'
  }
  /** Whether the functions of the answer that has just come are being carried out, after which it goes on. */
  private get isCarryingOut() {
    const last = this.messages.messages.at(-1)
    return this.isSettling && last !== undefined && last.id === this.heard
  }
  /** The function whose call or result the reply goes on from, while it says nothing yet; null for none. */
  get calling(): { name: string; input: unknown } | null {
    if (this.activity !== 'thinking') return null
    const last = this.messages.messages.at(-1)
    return last?.role === 'assistant' ? lastCall(last) : null
  }
  get blocked(): Blocked | null {
    if (!this.isOnline) return 'offline'
    if (this.isSignInNeeded) return 'signIn'
    if (this.limit) return 'limit'
    return this.reading === 'lost' ? 'unreachable' : null
  }
  /** Whether nothing in it may be sent or applied. */
  get isReadOnly() {
    return !this.props.isAllowed()
  }
  /** Whether a message can be sent, if there is one. */
  get isReady() {
    return this.canAsk && !this.isSettling
  }
  private get canAsk() {
    return !this.isReadOnly && this.blocked === null && this.reading === 'read' && !this.isReplying
  }
  /** Whether the results of functions can be sent: they are no messages, so the limit of the day is not theirs. */
  private get canAnswer() {
    const isOfDay = this.blocked === 'limit' && this.limit?.of === 'day'
    if (this.isReadOnly || (this.blocked !== null && !isOfDay)) return false
    return this.reading === 'read' && !this.isReplying
  }
  get canSend() {
    return this.isReady && this.draft.trim() !== ''
  }

  /** Follows the network until the returned stop, which leaves the reply to the service. */
  start() {
    this.isEnded = false
    if (this.props.limit) runInAction(() => this.keepLimit(this.props.limit!))
    // What was decided before the consent waits to be told.
    const unfollow = reaction(this.props.isAllowed, (isAllowed) => {
      if (isAllowed) void this.settle()
    })
    const unwatch = this.props.api.watchOnline((isOnline) => {
      runInAction(() => (this.isOnline = isOnline))
      if (!isOnline) return
      this.retryReading.now()
      this.retryStop.now()
      this.feed?.connectNow()
      void this.settle()
    })
    return () => {
      this.isEnded = true
      // The service may never have got it.
      if (this.unsent !== null) this.putBack(this.unsent.text)
      unfollow()
      unwatch()
      this.retryReading.cancel()
      this.retryStop.cancel()
      clearTimeout(this.limitTimer)
      void this.assembler.stop()
    }
  }

  /** Reads the chat the account left open, once. */
  readonly open = async () => {
    if (this.reading !== 'not yet') return
    const { unsent } = this
    await this.read(unsent ? messageOf(unsent) : undefined)
  }

  /**
   * Shows what another device has added to the open chat, or that it has deleted it. Quietly: while anything goes on
   * here, without a connection and when there is nothing new the chat stays as it is.
   */
  readonly catchUp = async () => {
    const { id } = this
    const { messages } = this.messages
    const isIdle = () =>
      !this.isEnded &&
      this.reading === 'read' &&
      !this.isReplying &&
      !this.isSettling &&
      this.unsent === null &&
      this.messages.messages === messages
    if (id === null || !isIdle()) return
    const answer = await this.props.api.readChat(id)
    if (answer.kind !== 'read' || !isIdle() || answer.chat?.lastReply.id === this.lastReply) return
    this.show(answer.chat)
  }

  readonly type = (draft: string) => {
    this.draft = draft
  }

  /** Sends the draft, or `text` in place of it, as an example is. */
  readonly send = (text?: string) => {
    const message = (text ?? this.draft).trim()
    if (!this.isReady || message === '') return
    if (text === undefined) this.type('')
    const undecided = this.calls.proposals.filter(({ isOpen }) => isOpen)
    if (undecided.length === 0) return this.ask(message)
    // The model must not count on a decision nobody has made: the message closes the open cards.
    this.waitFor({ id: '', text: message })
    runInAction(() => (this.isSettling = true))
    void Promise.all(undecided.map((proposal) => proposal.close())).then(() => {
      runInAction(() => (this.isSettling = false))
      if (!this.isEnded) this.ask(message)
    })
  }
  private ask(text: string) {
    if (this.id === null) {
      const id = this.props.newId()
      runInAction(() => (this.id = id))
      this.props.remember(id)
    }
    const id = this.props.newId()
    this.seen = this.context.shown
    this.waitFor({ id, text })
    this.expect({ message: { id, text }, ...this.unheardResults(this.messages.messages.at(-1)) })
    void this.assembler.sendMessage(messageOf({ id, text }))
  }

  /**
   * Asks for the last reply anew after it was stopped or broke off: the same message under another reply, or the
   * same results if it went on from them.
   */
  readonly retry = () => {
    const last = this.turns.at(-1)
    if (!this.isReady || !last?.ending) return
    runInAction(() => this.endings.delete(last.asked.id))
    const answer = last.answer && upToResults(last.answer)
    if (answer) {
      this.replaceLast(answer)
      // The service has what it found itself.
      const answered = callsOf(answer).answered.filter(({ call }) => !isOfService(call))
      return this.goOn(answered.map((each) => this.calls.resultAgain(each)))
    }
    const { id } = last.asked
    // The service may not have got the results that went with it.
    const before = this.messages.messages.findIndex((message) => message.id === id) - 1
    const results = this.unheardResults(this.messages.messages[before])
    this.expect({ message: { id, text: textOf(last.asked) }, ...results })
    void this.assembler.regenerate()
  }

  /** Asks the last reply to go on from the results of the functions it has called. */
  private goOn(results: readonly CallResult[]) {
    const last = this.messages.messages.at(-1)!
    this.replaceLast(withResults(last, results))
    this.expect({ results: results.slice(-mostResults) })
    void this.assembler.sendMessage()
  }
  private replaceLast(message: UIMessage) {
    this.messages.messages = [...this.messages.messages.slice(0, -1), message]
  }

  /**
   * What the service has yet to hear: the results of the last calls, and what the user has decided since about the
   * earlier ones, as after «Отменить». `answer` is the one before the message they go with.
   */
  private unheardResults(answer: UIMessage | undefined): Pick<AskedReply, 'results'> {
    const open = answer?.role === 'assistant' && !this.hasEnding ? callsOf(answer).open : []
    const results = new Map(
      this.calls.proposals.flatMap(({ call, isUntold, result }) =>
        isUntold && result ? [[call.call, result]] : [],
      ),
    )
    for (const call of open) {
      const result = this.calls.resultOf(call)
      if (result) results.set(call.call, result)
    }
    return results.size === 0 ? {} : { results: [...results.values()].slice(-mostResults) }
  }
  /** Whether the last reply was stopped or broke off: nobody waits for the calls in it. */
  private get hasEnding() {
    const asked = lastAsked(this.messages.messages)
    return asked !== undefined && this.endings.has(asked.id)
  }

  /**
   * Carries out the functions the last reply has called and shows the cards of the others. Once each call has a
   * result the reply goes on, also of what was decided before a restart or without a network.
   */
  private async settle(): Promise<void> {
    if (this.isSettling || this.isEnded || this.reading !== 'read') return
    const { messages } = this.messages
    const openIn = (message: UIMessage | undefined) =>
      message?.role === 'assistant' && !this.isReplying && !this.hasEnding
        ? callsOf(message).open.map((call) => ({
            ...call,
            isAskedHere: message.id === this.askedHere,
          }))
        : []
    const unopened = [
      ...messages.flatMap((message) =>
        callsOf(message).answered.flatMap(({ call }) => ('output' in call ? [call] : [])),
      ),
      ...openIn(messages.at(-1)),
    ].filter(this.calls.isNew)
    if (unopened.length > 0) {
      runInAction(() => (this.isSettling = true))
      // Rejected, the space of the account is closed, and the chat with it.
      const screens = await this.calls.open(unopened).catch(() => null)
      runInAction(() => (this.isSettling = false))
      if (this.isEnded || screens === null) return
      for (const { message, screen } of screens)
        if (message === this.heard) this.props.openScreen(screen)
      // A reply may have ended meanwhile with calls of its own.
      return this.settle()
    }
    if (this.isEnded || !this.canAnswer) return
    const last = this.messages.messages.at(-1)
    const open = openIn(last)
    const results = open.flatMap((call) => this.calls.resultOf(call) ?? [])
    if (!last || open.length === 0 || results.length < open.length) return
    // The model has said it and shown it: it hears of that with the next message. What failed it corrects at
    // once, but not after a restart: the reply was over, and only its tasks have gone since.
    const isWhole = last.id !== this.heard || results.every((result) => 'output' in result)
    const isLast = open.every((call) => this.calls.isLast(call))
    if (isLast && isWhole && hasWordsSinceResults(last)) return
    this.goOn(results)
  }

  /** «Стоп»: the service ends the reply, and the last events of it tell so. */
  readonly stop = () => {
    if (!this.isReplying || this.isStopping) return
    runInAction(() => (this.isStopping = true))
    this.askToStop()
  }

  private askToStop() {
    const { feed } = this
    if (!this.isStopping || !feed) return
    // Nobody waits for the connection to be back: it ends here, and `finish` tells the service.
    if (feed.isLost) void this.assembler.stop()
    // Until its first event the service may not know the reply.
    else if (feed.hasBegun) this.stopInService(feed.reply)
  }
  /** Tells the service until it has heard; a reply it never got, or one that is over, is nothing to stop. */
  private stopInService(reply: string) {
    void this.props.api.stopReply(this.id!, reply).then((isHeard) => {
      if (!isHeard && !this.isEnded) this.retryStop.later(() => this.stopInService(reply))
    })
  }

  /** Puts a request for a reply into the feed that the package `ai` opens next. */
  private expect(asked: Omit<AskedReply, 'id' | 'seen'>) {
    const id = this.props.newId()
    // A reply from before a restart goes on with what is open now.
    if (this.seen === undefined) this.seen = this.context.shown
    const isShown = this.seen && !this.context.hides(this.seen)
    this.follow(id, { id, ...asked, ...(isShown && { seen: this.seen! }) })
  }
  /** Listens next to the reply `reply`, which begins with the request `asked` or was asked for before. */
  private follow(reply: string, asked: AskedReply | null) {
    const { api } = this.props
    // The decisions the request tells of. One made meanwhile is another version, and one that was taken back is
    // not told by the result the reply went on from.
    const told = this.calls.proposals.flatMap((proposal) =>
      asked?.results?.some((sent) => proposal.isToldBy(sent))
        ? [{ proposal, version: proposal.version }]
        : [],
    )
    const feed: ReplyFeed = new ReplyFeed({
      ...{ api, chat: this.id!, reply, asked },
      onChange: () => {
        this.askToStop()
        if (feed.isTaken) this.waitFor(null)
        if (!feed.hasBegun) return
        for (const { proposal, version } of told.splice(0)) void proposal.wasHeard(version)
      },
    })
    this.lastReply = reply
    runInAction(() => (this.feed = feed))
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
      if (!isStopping || this.isEnded) return
      this.endings.set(asked.id, 'stopped')
      return this.stopInService(feed.reply)
    }
    if (feed.wasStopped) this.endings.set(asked.id, 'stopped')
    if (!isError) {
      this.heard = this.messages.messages.at(-1)?.id ?? null
      this.askedHere = feed.isAskedHere ? this.heard : null
      return void this.settle()
    }
    if (error instanceof ReplyLimited) {
      this.keepLimit(error.limit)
      return void this.read(feed.isOfMessage ? asked : undefined)
    }
    const reason = error instanceof ReplyRefused ? error.reason : null
    // Told first: what is read now must not ask again.
    if (reason === 'access') this.props.onDenied()
    // The service knows more about the chat than this device.
    if (reason === 'access' || reason === 'conflict' || reason === 'gone' || reason === 'unknown')
      return void this.read(feed.isOfMessage ? asked : undefined)
    this.isSignInNeeded = reason === 'signIn'
    // The next sign-in opens the chat anew, without a message the service has not got.
    if (this.isSignInNeeded && !feed.hasBegun)
      return feed.isOfMessage ? this.takeBack(asked) : undefined
    this.endings.set(asked.id, 'interrupted')
  }

  /** Holds the limit until its end, in short waits: a timer stands while the Mac sleeps and cannot last a month. */
  private keepLimit(limit: Limit) {
    // A new object: what is shown says «завтра», and that changes with the day.
    this.limit = { ...limit }
    const left = Date.parse(limit.until) - Date.now()
    this.limitTimer = setTimeout(
      () => {
        if (Date.now() < Date.parse(limit.until)) return this.keepLimit(limit)
        runInAction(() => (this.limit = null))
        // What was decided meanwhile waits to be told.
        void this.settle()
      },
      Math.min(Math.max(left, 1000), 60_000),
    )
  }

  /** Shows the chat as the service keeps it. `asked` is a message it may not have taken. */
  private async read(asked?: UIMessage): Promise<void> {
    const { id } = this
    runInAction(() => (this.reading = id === null ? 'read' : 'reading'))
    // The app was ended before it kept the number of the chat the message began.
    if (id === null) return asked && runInAction(() => this.takeBack(asked))
    const answer = await this.props.api.readChat(id)
    if (this.isEnded) return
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

  /** Puts a message the service has no place for back into the field, before what is typed since. */
  private takeBack(asked: UIMessage) {
    this.messages.messages = this.messages.messages.filter(({ id }) => id !== asked.id)
    this.putBack(textOf(asked))
    for (const proposal of this.calls.proposals) proposal.reopen()
  }

  /** Keeps the message the service has not taken yet; null once it has. */
  private waitFor(message: UnsentMessage | null) {
    runInAction(() => (this.unsent = message))
  }

  private putBack(message: string) {
    this.waitFor(null)
    this.type([message, this.draft].filter((text) => text !== '').join('\n'))
  }

  private show(chat: StoredChat | null, asked?: UIMessage) {
    const messages = chat?.messages ?? []
    this.reading = 'read'
    this.heard = null
    this.messages.messages = messages
    this.endings.clear()
    const last = messages.at(-1)
    this.calls.forget(last?.role === 'assistant' ? callsOf(last).open : [])
    if (asked && !messages.some(({ id }) => id === asked.id)) this.takeBack(asked)
    this.unsent = null
    if (!chat) {
      // It was deleted, perhaps on another device: the next message begins a chat of its own.
      this.id = null
      return this.props.remember(null)
    }
    const { id, status } = chat.lastReply
    this.lastReply = id
    const answered = lastAsked(messages)
    if (answered && (status === 'stopped' || status === 'interrupted'))
      this.endings.set(answered.id, status)
    if (status === 'running') {
      this.follow(id, null)
      // A reply that goes on from results writes the message that has them. The package begins a resumed one from
      // nothing, and what the message had would be gone.
      if (last?.role === 'assistant') void this.assembler.sendMessage()
      else void this.assembler.resumeStream()
    }
    void this.settle()
  }
}
