import type {
  AcceptedChange,
  ProposalResult,
  ProposalState,
  ProposedTask,
  SettingsValues,
} from '@steady/task-sync'
import type {
  Access,
  Answered,
  AskedReply,
  AssistantApi,
  ChatReading,
  FunctionCall,
  OpenedCall,
  PastChat,
  ProposalDecision,
  ReplyUpdate,
  StoredChat,
} from '../assistant.ts'

export type Recording = {
  asked: string
  waits_after: number
  events: unknown[]
  chat: { messages: StoredChat['messages']; last_reply: StoredChat['lastReply'] }
}

/** How a test runner stands in for a function and reads a recorded stream of `contracts/assistant-streams`. */
type Runner = {
  fn: <Given extends unknown[], Result>(
    run: (...given: Given) => Result,
  ) => (...given: Given) => Result
  read: (name: string) => string
}

/** What the service itself has sent: its tests write these files. */
export function readRecording(
  read: Runner['read'],
  name: string,
  reply = '{reply}',
  message = 'message',
  answer = '{answer}',
): Recording {
  const text = read(name).replaceAll('{reply}', reply).replaceAll('{answer}', answer)
  return JSON.parse(text.replaceAll('"id": "message"', `"id": ${JSON.stringify(message)}`))
}

type Decision = ProposalState & { id: string }
/** What the recorded calls always have. */
type Named = Pick<ProposedTask, 'title' | 'day' | 'project'>

/** What a card of tasks that are there already tells once it is applied. */
function appliedBy(change: Exclude<AcceptedChange, { kind: 'create' }>): ProposalResult {
  const named = (id: string) => ({ id, title: id })
  if (change.kind === 'edit')
    return { status: 'applied', changed: change.tasks.map(({ task }) => named(task)) }
  if (change.kind === 'delete') return { status: 'applied', deleted: change.tasks.map(named) }
  if (change.kind === 'subtasks')
    return {
      ...{ status: 'applied', parent: named('parent') },
      added: change.subtasks.map(({ index, title }) => ({ id: `subtask-${index}`, title })),
    }
  if (change.kind === 'catalog')
    return {
      status: 'applied',
      catalog: change.changes.map(({ index, name = '' }) => ({
        ...{ action: 'create_project', id: `id-${index}`, name },
      })),
    }
  return { status: 'applied', settings: {} }
}

/** The functions of a device: it keeps what was decided, as the file of the account does, also over a restart. */
function createFunctions({ fn }: Runner) {
  const decisions = new Map<string, Decision>()
  /** What the functions that read and ask give, by their names. */
  const readings = new Map<string, (call: FunctionCall) => OpenedCall>()
  const heard: string[] = []
  let isBroken = false
  /** The working interval of the settings, and whether it is another one than the card shows. */
  let work = 25
  let isStale = false
  /** What the cards have asked to carry out. */
  const decided: ProposalDecision[] = []
  let writing = Promise.resolve()
  const waiting = { result: null, version: 0, isTold: true }
  const api: Pick<AssistantApi, 'openCalls' | 'decide' | 'keepTold'> = {
    openCalls: fn(async (calls: readonly FunctionCall[]) =>
      calls.map((each): OpenedCall => {
        const { call, name, input, output } = each
        const reading = readings.get(name)
        if (reading) return reading(each)
        const { tasks } = input as { tasks?: (Partial<ProposedTask> & Named)[] }
        if (name === 'propose_settings') {
          const values = input as SettingsValues
          const kept = decisions.get(call)
          const change = { kind: 'settings' as const, values, before: { work } }
          return { kind: 'proposed', change, state: kept ?? { ...waiting } }
        }
        if (name !== 'propose_create' || !tasks)
          return {
            kind: 'answered',
            result:
              output !== undefined ? null : tasks ? { call, output: 1 } : { call, error: 'no' },
          }
        const kept = decisions.get(call)
        const told = { result: (output ?? null) as ProposalResult | null, version: 0, isTold: true }
        const change = {
          ...{ kind: 'create' as const },
          tasks: tasks.map((task) => ({
            ...{ time: null, labels: [], repeat: null, subtasks: [], ...task },
          })),
        }
        return { kind: 'proposed', change, state: kept && !kept.isTold ? kept : told }
      }),
    ),
    async decide({ call }, decision) {
      await writing
      if (isBroken) throw new Error('disk')
      const { version } = decisions.get(call) ?? waiting
      decided.push(decision)
      if (decision.kind === 'apply' && decision.change.kind !== 'create' && isStale) {
        isStale = false
        const { kind } = decision.change
        return { stale: `${kind === 'settings' ? 'Настройки' : 'Задачи'} уже изменились` }
      }
      const result: ProposalResult | null =
        decision.kind === 'undo'
          ? null
          : decision.kind === 'decline'
            ? { status: 'cancelled', closed_by_message: decision.byMessage }
            : decision.change.kind === 'create'
              ? {
                  status: 'applied',
                  tasks: decision.change.tasks.map(({ index, ...task }) => ({
                    ...{ ...task, id: 'task-' + index, subtasks: [] },
                  })),
                }
              : appliedBy(decision.change)
      const state = { id: call, result, version: version + 1, isTold: false }
      decisions.set(call, state)
      return { state }
    },
    async keepTold({ call }, version) {
      heard.push(`${call}/${version}`)
      const kept = decisions.get(call)
      if (kept?.version === version) kept.isTold = true
    },
  }
  return {
    ...{ api, heard, decisions, readings, decided },
    /** The next card is out of date. */
    goesStale: () => void (isStale = true),
    changesWork(to: number) {
      work = to
      isStale = true
    },
    breaks: (broken: boolean) => void (isBroken = broken),
    /** Holds the decisions back until the returned function. */
    holds() {
      let release = () => {}
      writing = new Promise((resolve) => (release = resolve))
      return release
    },
  }
}

/** A service whose connections the test opens, cuts and feeds with recorded events. */
export function createScripted(runner: Runner) {
  const { fn } = runner
  type Connection = {
    chat: string
    /** The request that opened it; null for one that goes on with `reply` after a number. */
    asked: AskedReply | null
    reply: string
    after: number
    send: (update: ReplyUpdate) => void
    isOpen: boolean
  }
  const connections: Connection[] = []
  const stopped: string[] = []
  let stored: ChatReading = { kind: 'read', chat: null }
  let canStop = true
  const online = new Set<(isOnline: boolean) => void>()
  const connect = (more: Pick<Connection, 'chat' | 'asked' | 'reply' | 'after' | 'send'>) => {
    const connection = { ...more, isOpen: true }
    connections.push(connection)
    return () => void (connection.isOpen = false)
  }
  const functions = createFunctions(runner)
  const consent = {
    ...{ version: 'v1', purpose: '', sent: '', recipientsNote: '', changes: '', summary: '' },
  }
  const account = {
    access: { state: 'on', consent } as Access,
    chats: [] as PastChat[],
    /** Refuses or loses every request but a reply, until it is null again. */
    trouble: null as Exclude<Answered<never>, { kind: 'read' }> | null,
  }
  const answer = <T>(value: () => T): Promise<Answered<T>> =>
    Promise.resolve(account.trouble ?? { kind: 'read', value: value() })
  const api: AssistantApi = {
    ...functions.api,
    readAccess: fn(() => answer(() => account.access)),
    giveConsent: fn(async (version: string): Promise<Answered<Access>> => {
      if (version !== account.access.consent.version) return { kind: 'refused', reason: 'conflict' }
      return answer(() => (account.access = { ...account.access, state: 'on' }))
    }),
    withdrawConsent: fn((deleteChats: boolean) =>
      answer(() => {
        account.access = { ...account.access, state: 'off' }
        if (deleteChats) account.chats = []
        return null
      }),
    ),
    listChats: fn(() => answer(() => account.chats)),
    deleteChat: fn(async (chat: string): Promise<Answered<null>> => {
      if (!account.trouble && !account.chats.some(({ id }) => id === chat))
        return { kind: 'refused', reason: 'unknown' }
      return answer(() => {
        account.chats = account.chats.filter(({ id }) => id !== chat)
        return null
      })
    }),
    readChat: fn(async () => stored),
    startReply: (chat, asked, send) => connect({ chat, asked, reply: asked.id, after: 0, send }),
    followReply: (chat, reply, after, send) => connect({ chat, asked: null, reply, after, send }),
    async stopReply(_chat, reply) {
      stopped.push(reply)
      return canStop
    },
    watchTasks: () => () => {},
    watchOnline(listener) {
      online.add(listener)
      listener(true)
      return () => void online.delete(listener)
    },
  }
  const last = () => connections.at(-1)!
  return {
    ...{ api, connections, stopped, last, functions, account },
    stores: (chat: ChatReading) => void (stored = chat),
    refusesStop: (refuses: boolean) => void (canStop = !refuses),
    goOnline: (isOnline: boolean) => online.forEach((tell) => tell(isOnline)),
    /** Sends the events of a recorded reply with the numbers `from` to `to`, both included. */
    play(name: string, from: number, to = Infinity, answer?: string) {
      const connection = last()
      readRecording(runner.read, name, connection.reply, 'message', answer).events.forEach(
        (event, index) => {
          if (index + 1 < from || index + 1 > to) return
          const data = typeof event === 'string' ? event : JSON.stringify(event)
          connection.send({ kind: 'event', number: index + 1, data })
        },
      )
    },
  }
}
