import type { ChatState, ChatStatus, UIMessage } from 'ai/ui'
import { action, makeObservable, observableRef, runInAction } from 'mobx'

/**
 * The state of the package `ai` in MobX, in place of its React hook. The messages are held by reference: the
 * package copies them, which fails on objects that MobX observes to their depth, and changes the last one in
 * place, so each change is kept as a copy.
 */
export class ChatMessages implements ChatState<UIMessage> {
  messages: UIMessage[] = []
  private shownStatus: ChatStatus = 'ready'
  private shownError: Error | undefined = undefined

  constructor() {
    makeObservable<this, 'shownStatus' | 'shownError'>(this, {
      ...{ messages: observableRef, shownStatus: observableRef, shownError: observableRef },
      ...{ pushMessage: action, popMessage: action, replaceMessage: action },
    })
  }

  // The package assigns these itself.
  get status() {
    return this.shownStatus
  }
  set status(status) {
    runInAction(() => (this.shownStatus = status))
  }
  get error() {
    return this.shownError
  }
  set error(error) {
    runInAction(() => (this.shownError = error))
  }

  readonly pushMessage = (message: UIMessage) => {
    this.messages = [...this.messages, this.snapshot(message)]
  }
  readonly popMessage = () => {
    this.messages = this.messages.slice(0, -1)
  }
  readonly replaceMessage = (index: number, message: UIMessage) => {
    this.messages = this.messages.map((kept, at) => (at === index ? this.snapshot(message) : kept))
  }
  readonly snapshot = <T>(thing: T): T => structuredClone(thing)
}
