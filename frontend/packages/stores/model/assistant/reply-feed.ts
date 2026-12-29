import type { UIMessageChunk } from 'ai/ui'
import { makeObservable, observable, runInAction } from 'mobx'
import type { AskedReply, AssistantApi, Limit, Refusal, ReplyUpdate } from './assistant-api.ts'
import { Retry } from './retry.ts'

export class ReplyRefused extends Error {
  readonly reason: Refusal

  constructor(reason: Refusal) {
    super(reason)
    this.reason = reason
  }
}

export class ReplyLimited extends Error {
  readonly limit: Limit

  constructor(limit: Limit) {
    super('limited')
    this.limit = limit
  }
}

type ReplyFeedProps = {
  api: Pick<AssistantApi, 'startReply' | 'followReply'>
  chat: string
  reply: string
  /** The request it begins with; null for a reply that was asked for before. */
  asked: AskedReply | null
  /** The first event came, or the connection came or went. */
  onChange: () => void
}

/** The last event of every reply, after the chunks. */
const done = '[DONE]'

/**
 * One reply of the service as one stream of chunks, over as many connections as it takes. A new one goes on
 * after the last number that came, and what is told again is left out.
 */
export class ReplyFeed {
  readonly reply: string
  /** Whether its request may carry a message: not one with the results of functions alone. */
  readonly isOfMessage: boolean
  /** Whether this device has asked for it, not another one or an earlier run. */
  readonly isAskedHere: boolean
  /** Whether it waits for a connection. */
  isLost = false
  /** Whether the service has accepted the request, though the reply may not have begun. */
  isTaken: boolean
  /** Whether the service has the reply for sure: it told so before, or an event has come. */
  hasBegun: boolean
  /** Whether the service ended it on «Стоп». */
  wasStopped = false
  private last = 0
  private readonly props: ReplyFeedProps
  private readonly retry = new Retry()
  private disconnect = () => {}

  constructor(props: ReplyFeedProps) {
    this.props = props
    this.isOfMessage = props.asked === null || props.asked.message !== undefined
    this.isAskedHere = props.asked !== null
    this.reply = props.reply
    this.hasBegun = props.asked === null
    this.isTaken = this.hasBegun
    makeObservable(this, { isLost: observable })
  }

  /** The chunks to the end of the reply; `signal` stops listening and leaves the reply going on. */
  open(signal: AbortSignal | undefined): ReadableStream<UIMessageChunk> {
    return new ReadableStream({
      start: (controller) => {
        signal?.addEventListener('abort', () => {
          this.close()
          controller.error(signal.reason)
        })
        this.connect(controller)
      },
      cancel: () => this.close(),
    })
  }
  /** The network is back: a wait for the next try is over. */
  connectNow() {
    this.retry.now()
  }

  private close() {
    this.disconnect()
    this.retry.cancel()
  }

  private connect(controller: ReadableStreamDefaultController<UIMessageChunk>) {
    const { api, chat, reply, asked } = this.props
    let isOver = false
    const receive = (update: ReplyUpdate) => {
      if (isOver) return
      if (update.kind === 'open') {
        this.isTaken = true
        this.props.onChange()
        return this.setLost(false)
      }
      if (update.kind === 'event') return this.take(update, controller)
      isOver = true
      this.close()
      if (update.kind === 'refused') return controller.error(new ReplyRefused(update.reason))
      if (update.kind === 'limited') return controller.error(new ReplyLimited(update.limit))
      this.retry.later(() => this.connect(controller))
      this.setLost(true)
    }
    const stop =
      this.last === 0 && asked
        ? api.startReply(chat, asked, receive)
        : api.followReply(chat, reply, this.last, receive)
    this.disconnect = () => {
      isOver = true
      stop()
    }
  }

  private take(
    { number, data }: Extract<ReplyUpdate, { kind: 'event' }>,
    controller: ReadableStreamDefaultController<UIMessageChunk>,
  ) {
    this.retry.worked()
    this.setLost(false)
    if (number <= this.last) return
    this.last = number
    if (data === done) {
      this.close()
      return controller.close()
    }
    const chunk = JSON.parse(data) as UIMessageChunk
    if (chunk.type === 'abort') this.wasStopped = true
    controller.enqueue(chunk)
    if (this.hasBegun) return
    this.hasBegun = true
    this.isTaken = true
    this.props.onChange()
  }

  private setLost(isLost: boolean) {
    if (this.isLost === isLost) return
    runInAction(() => (this.isLost = isLost))
    this.props.onChange()
  }
}
