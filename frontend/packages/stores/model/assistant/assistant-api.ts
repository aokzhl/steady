import type {
  AcceptedChange,
  ProposalAnswer,
  ProposalState,
  ProposedChange,
  TaskList,
  ReferredTask,
  ViewModule,
} from '@steady/task-sync'
import type { UIMessage } from 'ai/ui'

/** The longest message the service takes, in characters. */
export const longestMessage = 20_000

/** How a reply ended without all it had to say. */
export type ReplyEnding = 'stopped' | 'interrupted'

/**
 * Why the service gives no reply: the chat has gone on without this device (`conflict`), the events are deleted
 * a day after the reply (`gone`), there is no such reply (`unknown`), the account is not in the beta or has not
 * consented (`access`) or its session is closed.
 */
export type Refusal = 'conflict' | 'gone' | 'unknown' | 'access' | 'signIn' | 'failed'

/** What a request that is no reply came to. */
export type Answered<T> =
  | { kind: 'read'; value: T }
  | { kind: 'lost' }
  | { kind: 'refused'; reason: Refusal }

/** What the person consents to, in the words of the service. Its version is what the consent holds for. */
export type ConsentText = {
  version: string
  purpose: string
  sent: string
  recipientsNote: string
  changes: string
  /** All of it in a line, for the settings. */
  summary: string
}

/** Whether the account may use the Assistant: it has consented, it has not, or it is not in the beta. */
export type AccessState = 'on' | 'off' | 'closed'
export type Access = { state: AccessState; consent: ConsentText }

export type PastChat = {
  id: string
  /** The beginning of its first message. */
  title: string
  /** When the person last wrote in it, in ISO 8601. */
  lastMessageAt: string
}

/** What is used up: the messages of the person for the day or the money of the whole service for the month. */
export type Limit = {
  of: 'day' | 'month'
  /** When the Assistant answers again, in ISO 8601. */
  until: string
}

/** What came of the call `call` of a function, for the model, or why it could not be carried out. */
export type CallResult = { call: string } & ({ output: unknown } | { error: string })

/** The most results one request takes. */
export const mostResults = 32

/**
 * What the user has open, which «Вижу: …» names and the model is told of: a list, a project, a label, a task by
 * its reference (`taskReference`) or another module. `id` is as the functions of the model take it.
 */
export type Seen = {
  kind: 'list' | 'project' | 'label' | 'task' | 'module'
  id: string
  name: string
}

/**
 * What a client asks: a message of the person, the results of the functions the last reply has called, or both.
 * With a message a result may also be a later one of an earlier call.
 */
export type AskedReply = {
  /** Made up by the client: a repeated request with it gets the same reply. */
  id: string
  message?: { id: string; text: string }
  results?: CallResult[]
  /** Absent when there is nothing, or the user has hidden it from the Assistant. */
  seen?: Seen
}

/** A function the model has called in the message `message` of the chat. */
export type FunctionCall = {
  message: string
  call: string
  name: string
  /** The arguments as the model wrote them: nobody has checked them. */
  input: unknown
  /** What the service has as the result; absent while it waits for one. */
  output?: unknown
  /**
   * Whether this device has asked for the reply that called it and heard it to its end. Any other call may be of a
   * card that waits on another device: what is missing on this one is no answer to it.
   */
  isAskedHere?: boolean
}

/** A call that proposes a change, with what is known of the decision. */
export type OpenedProposal = {
  kind: 'proposed'
  change: ProposedChange
  state: ProposalState
}

/** A question with choices: the next message answers it, a choice or words of the user. */
export type AskedChoice = { kind: 'asked'; question: string; options: readonly string[] }

/** «Отчёт» as a card tells it: what the model was given, whatever has been counted since. */
export type ShownReport = {
  from: string
  through: string
  /** The whole of it in words, as in «Отчёт». */
  time: string
  rows: readonly { title: string; time: string; seconds: number }[]
  /** How many rows are left out. */
  more: number
}

/** The card of a function that has been carried out. */
export type ShownResult =
  /** The tasks by their references: the card reads them itself, so it has them as they are now. */
  | { kind: 'tasks'; title: string; tasks: readonly string[] }
  | { kind: 'report'; report: ShownReport }
  /** Notes by the references of their tasks, with the words of each to mark; null when only its title fits. */
  | { kind: 'notes'; notes: readonly { task: string; words: string | null }[] }

/** A screen the model opens for the user. */
export type AskedScreen =
  | { kind: 'list'; list: TaskList }
  | { kind: 'project' | 'label'; id: string }
  | { kind: 'task'; occurrence: string }
  | { kind: 'module'; module: Exclude<ViewModule, 'tasks'> }
  | { kind: 'settings' | 'account' }

/** A task whose note the model has read: a stranger may have written in it. */
export type ReadNote = { task: string; title: string }

/** What a client makes of a call. */
export type OpenedCall =
  /** It is carried out, or its arguments are wrong: the model gets the result. Null when it has one. */
  | {
      kind: 'answered'
      result: CallResult | null
      shows?: ShownResult
      opens?: AskedScreen
      /** The notes the model has got with it. */
      notes?: readonly ReadNote[]
      /** Nothing is left to say after it: once the model has written its words, the reply is over, unless it failed. */
      isLast?: true
    }
  /** It waits for the person, and a card shows it. */
  | OpenedProposal
  | AskedChoice

export type ProposalDecision =
  | { kind: 'apply'; change: AcceptedChange }
  /** «Не надо», or the next message instead of a decision. */
  | { kind: 'decline'; byMessage: boolean }
  | { kind: 'undo' }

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

/**
 * The service of the Assistant for one account, and the functions the client carries out for the model. Each client
 * gives its own. Of the service nothing rejects.
 */
export type AssistantApi = {
  readAccess(): Promise<Answered<Access>>
  /** Consents to the text of the version; refused with `conflict` when there is a newer one. */
  giveConsent(version: string): Promise<Answered<Access>>
  /** Takes the consent back, and deletes all chats if asked to. */
  withdrawConsent(deleteChats: boolean): Promise<Answered<null>>
  /** The chats of the account, the last used first. */
  listChats(): Promise<Answered<PastChat[]>>
  deleteChat(chat: string): Promise<Answered<null>>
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
  /** Carries out calls of functions, or tells what they propose, in their order. */
  openCalls(calls: readonly FunctionCall[]): Promise<OpenedCall[]>
  /** Carries out what the person has decided about a call that proposes a change. */
  decide(call: FunctionCall, decision: ProposalDecision): Promise<ProposalAnswer>
  /** Keeps that the service has heard of the decision `version` about a call. */
  keepTold(call: FunctionCall, version: number): Promise<void>
  /**
   * Calls `listener` with the tasks of the references and their notes, in the same order, now and after each change; null for one
   * that is gone, and for all of them when they cannot be read.
   */
  watchTasks(
    references: readonly string[],
    listener: (tasks: (ReferredTask | null)[] | null) => void,
  ): () => void
  /** Tells whether the device has a network, now and with every change. */
  watchOnline(listener: (isOnline: boolean) => void): () => void
}
