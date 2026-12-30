import { action, computed, makeObservable, observable, observableRef, runInAction } from 'mobx'
import type {
  AccessState,
  AskedScreen,
  Answered,
  AssistantApi,
  ConsentText,
  Limit,
  PastChat,
  Refusal,
} from './assistant-api.ts'
import { AssistantChat, type UnsentMessage } from './assistant-chat.ts'
import { Retry } from './retry.ts'
import type { SeenContext } from './seen-context.ts'

/** What the client keeps of the Assistant for its next start. */
export type RememberedAssistant = {
  /** The open chat; null before its first message. */
  chat: string | null
  /** What the service last told; null for an account that may not use it. */
  assistant: Exclude<AccessState, 'closed'> | null
}

type AssistantProps = {
  api: AssistantApi
  remembered: RememberedAssistant
  /** What was typed before in another sign-in of the same account. */
  draft?: string
  /** See `AssistantChat`. */
  unsent?: UnsentMessage | null
  remember: (change: Partial<RememberedAssistant>) => void
  /** What the user has open, one for all the chats: what they hide stays so in the next one. */
  context: SeenContext
  /** Opens a screen the user has asked for. */
  openScreen: (screen: AskedScreen) => void
  /** A new UUID. */
  newId: () => string
}

/** Why something was not done. */
export type Failure = 'lost' | Refusal

/** A command that the service has not carried out. */
export class NotDone extends Error {
  readonly reason: Failure

  constructor(reason: Failure) {
    super(reason)
    this.reason = reason
  }
}

/**
 * The Assistant of one account: whether the account may use it, the open chat and the past ones. Nothing is sent
 * to the model before the person has consented, and past chats can be read and deleted without that. One for the
 * open space.
 */
export class Assistant {
  /** Null until the service has told, on this start or before. */
  access: AccessState | null
  /** What to consent to; null until the service has told. */
  consent: ConsentText | null = null
  /** Why the service has not told of the access yet; null while it is asked, and once it has. */
  problem: Failure | null = null
  chat: AssistantChat
  /** The past chats as the service last told; null before that. */
  pastChats: readonly PastChat[] | null = null
  /** Why the past chats could not be read. */
  listProblem: Failure | null = null
  /** Whether the past chats show in place of the open one. */
  isListShown = false
  /** Whether a chat is read without the consent, in place of the question for it. */
  private readsPast = false
  private stopChat = () => {}
  private readonly props: AssistantProps
  private readonly retry = new Retry()
  /** The last reading of the access and of the list: an earlier one that comes late changes nothing. */
  private accessReading: object | null = null
  private listReading: object | null = null
  private isEnded = true

  constructor(props: AssistantProps) {
    this.props = props
    this.access = props.remembered.assistant
    this.chat = this.createChat(props.remembered.chat, {
      ...{ draft: props.draft ?? '', unsent: props.unsent ?? null, limit: null },
    })
    makeObservable<this, 'readsPast' | 'applyAccess' | 'switchTo'>(this, {
      ...{ access: observable, consent: observableRef, problem: observable, chat: observableRef },
      ...{ pastChats: observableRef, listProblem: observable, isListShown: observable },
      ...{ readsPast: observable, isThere: computed, asksConsent: computed },
      ...{
        applyAccess: action,
        switchTo: action,
        showList: action,
        askConsent: action,
        newChat: action,
      },
      openChat: action,
    })
  }

  /** Whether the account is known to be in the beta: nobody else sees anything of the Assistant. */
  get isThere() {
    return this.access === 'on' || this.access === 'off'
  }
  /** Whether the question for the consent takes the place of the chat. */
  get asksConsent() {
    return this.access === 'off' && !this.readsPast
  }

  /** Follows the network and asks for the access, until the returned stop. A reply is left to the service. */
  start() {
    this.isEnded = false
    this.stopChat = this.chat.start()
    const unwatch = this.props.api.watchOnline((isOnline) => isOnline && this.retry.now())
    void this.refresh()
    return () => {
      this.isEnded = true
      unwatch()
      this.retry.cancel()
      this.stopChat()
    }
  }

  /** Asks the service what holds now: another device or the team may have changed it. */
  readonly refresh = async (): Promise<void> => {
    const reading = {}
    this.accessReading = reading
    this.retry.cancel()
    const answer = await this.props.api.readAccess()
    if (this.isEnded || this.accessReading !== reading) return
    if (answer.kind === 'read') {
      this.retry.worked()
      return this.applyAccess(answer.value.state, answer.value.consent)
    }
    const problem = failureOf(answer)
    runInAction(() => (this.problem = problem))
    // The next sign-in opens the Assistant anew.
    if (problem !== 'signIn') this.retry.later(() => void this.refresh())
  }

  /** «Разрешить»: consents to the text that shows. */
  readonly allow = async (): Promise<void> => {
    const { consent } = this
    if (!consent) throw new NotDone('failed')
    const answer = await this.props.api.giveConsent(consent.version)
    if (this.isEnded) return
    if (answer.kind === 'read') {
      this.accessReading = null
      return this.applyAccess(answer.value.state, answer.value.consent)
    }
    // There is another text by now, or the account has left the beta.
    if (answer.kind === 'refused') await this.refresh()
    throw new NotDone(failureOf(answer))
  }

  /** «Отключить»: from now on nothing is sent. */
  readonly turnOff = async (deleteChats: boolean): Promise<void> => {
    const answer = await this.props.api.withdrawConsent(deleteChats)
    if (this.isEnded) return
    if (answer.kind !== 'read') {
      // It may have been done all the same.
      void this.refresh()
      throw new NotDone(failureOf(answer))
    }
    runInAction(() => {
      this.accessReading = null
      this.applyAccess('off', this.consent)
      if (deleteChats) {
        this.listReading = null
        this.pastChats = []
      }
      this.newChat()
    })
  }

  /** «Включить…»: shows the question for the consent. The chat that was read comes back after it. */
  askConsent() {
    this.isListShown = false
    this.readsPast = false
  }

  /** «Прошлые чаты» in place of the open one, read anew each time. */
  showList(isShown: boolean) {
    this.isListShown = isShown
    if (isShown) void this.readList()
  }
  readonly readList = async (): Promise<void> => {
    const reading = {}
    this.listReading = reading
    const answer = await this.props.api.listChats()
    if (this.isEnded || this.listReading !== reading) return
    runInAction(() => {
      if (answer.kind === 'read') this.pastChats = answer.value
      this.listProblem = answer.kind === 'read' ? null : failureOf(answer)
    })
  }

  /** Opens a past chat, also only for reading. A reply that goes on in the one before is left to the service. */
  openChat(id: string) {
    this.isListShown = false
    this.readsPast = this.access === 'off'
    if (id === this.chat.id) return
    this.switchTo(id)
  }
  /** «+»: an empty chat, which the service gets with its first message. */
  newChat() {
    this.askConsent()
    if (this.chat.id !== null) this.switchTo(null)
  }

  /** Deletes a past chat for all devices. */
  readonly deleteChat = async (id: string): Promise<void> => {
    const answer = await this.props.api.deleteChat(id)
    if (this.isEnded) return
    // Another device was first.
    const isGone =
      answer.kind === 'read' || (answer.kind === 'refused' && answer.reason === 'unknown')
    if (!isGone) throw new NotDone(failureOf(answer))
    runInAction(() => {
      // A list that is being read may still have it.
      this.listReading = null
      this.pastChats = this.pastChats?.filter((chat) => chat.id !== id) ?? null
      if (this.chat.id === id) this.switchTo(null)
    })
  }

  private applyAccess(access: AccessState, consent: ConsentText | null) {
    if (access !== this.access)
      this.props.remember({ assistant: access === 'closed' ? null : access })
    if (access !== 'off') this.readsPast = false
    ;[this.access, this.consent, this.problem] = [access, consent, null]
  }

  private createChat(
    id: string | null,
    left: { draft: string; unsent: UnsentMessage | null; limit: Limit | null },
  ): AssistantChat {
    const { api, newId, remember, context, openScreen } = this.props
    const chat: AssistantChat = new AssistantChat({
      ...{ api, chat: id, newId, context, openScreen, ...left },
      isAllowed: () => this.access === 'on',
      onDenied: () => {
        runInAction(() => this.applyAccess('off', this.consent))
        void this.refresh()
      },
      remember: (kept) => {
        if (this.chat !== chat) return
        // It was deleted, perhaps on another device, so nothing is left to read.
        if (kept === null) this.readsPast = false
        remember({ chat: kept })
      },
    })
    return chat
  }
  private switchTo(id: string | null) {
    if (id === null) this.readsPast = false
    this.stopChat()
    const { draft, limit } = this.chat
    this.chat = this.createChat(id, { draft, limit, unsent: null })
    this.props.remember({ chat: id })
    if (this.isEnded) return
    this.stopChat = this.chat.start()
    void this.chat.open()
  }
}

const failureOf = (answer: Exclude<Answered<never>, { kind: 'read' }>): Failure =>
  answer.kind === 'lost' ? 'lost' : answer.reason
