import type { PlaceStore } from '@steady/stores'
import { Assistant, SeenContext, type AskedScreen, type Seen } from '@steady/stores/assistant'
import { randomUUID } from 'expo-crypto'
import { action, makeObservable, observable, observableRef, reaction, runInAction } from 'mobx'
import { AppState, Keyboard } from 'react-native'
import { accountStore } from '@/modules/account'
import { onReturn } from '@/shared/lib/app-return'
import type { NoticeStore } from '@/shared/lib/notice-store'
import { assistantOrigin } from '../api/assistant-service'
import { keepLeftover, readLeftover } from '../api/draft-storage'
import { assistantApi } from '../service/assistant-api'

/** The rest of the app, as far as the Assistant sees and opens it. */
export type AssistantDesk = {
  /** What the user has open, observably; null for nothing. */
  seen: () => Seen | null
  /** Opens the details of an occurrence, by its id, over the chat. */
  openTask: (occurrence: string) => void
  /**
   * Closes the details over the chat, if there are any, once what is typed in them is kept, and gives their task as
   * it is from then on, observably.
   */
  leaveTask: (left: (task: () => Seen | null) => void) => void
  /** Opens the screen in the place of the chat, which `leave` closes, and of all the details. */
  openScreen: (screen: AskedScreen, leave: () => void) => void
  /**
   * Asks to stop the session of a time tool that is of one of the tasks, by their ids, before they are deleted: whether
   * there is one to stop, null when the user leaves everything as it is.
   */
  stopsSession: (
    tasks: readonly { taskId: string; isSubtask: boolean }[],
  ) => Promise<boolean | null>
  /** What the commands on the tasks have done. */
  readonly notice: NoticeStore
}

type OpenedFor = {
  /** The id of the account whose space is open. */
  account: string
  /** Where the user is in it, which is known by now. */
  place: PlaceStore
  desk: AssistantDesk
}

/** A phone without room for the draft, or with a file that is broken, keeps the chat: the draft is in memory. */
function trying<T>(act: () => T): T | null {
  try {
    return act()
  } catch (error) {
    console.error('Steady assistant draft', error)
    return null
  }
}

/**
 * The Assistant of the open account and whether its chat is over the screen. One for the open space, so a reply
 * goes on and the draft stays while the chat is closed. A restart opens the module, not the chat.
 */
export class AssistantPlace {
  /** Whether this build knows an Assistant at all: else nobody is told of one, also not in the settings. */
  readonly isAvailable = assistantOrigin !== null
  /** Null for a guest and until the place in the space is known. */
  assistant: Assistant | null = null
  isShown = false
  desk: AssistantDesk | null = null
  /** The task whose details over the chat have called it: until it closes it is about that one. */
  private about: (() => Seen | null) | null = null

  constructor() {
    makeObservable<this, 'about'>(this, {
      ...{ assistant: observableRef, about: observableRef },
      isShown: observable,
      show: action,
      close: action,
    })
  }

  readonly show = () => {
    this.isShown = true
  }
  /** Opens the chat from the details of a task; the ones over the chat give way to it. */
  readonly showWithTask = () => {
    this.assistant?.chat.context.showAgain()
    if (!this.isShown) return this.show()
    this.desk?.leaveTask((task) => runInAction(() => (this.about = task)))
  }
  readonly close = () => {
    this.isShown = false
    this.about = null
  }
  /** Opens the details of a task of a card, by its occurrence. */
  readonly openTask = (occurrence: string) => {
    Keyboard.dismiss()
    this.desk?.openTask(occurrence)
  }

  /**
   * Opens the Assistant of an account until the returned stop is called. One whose session is over stays to be
   * read; the next sign-in into the same account opens it anew, with a token of its own.
   */
  follow({ account, place, desk }: OpenedFor) {
    this.desk = desk
    let stop = () => {}
    const unfollow = reaction(
      () => accountStore.account?.id === account,
      (isSignedIn) => {
        if (!isSignedIn && this.assistant) return
        stop()
        stop = this.open({ account, place, desk })
      },
      { fireImmediately: true },
    )
    return () => {
      unfollow()
      stop()
      this.desk = null
      runInAction(() => (this.assistant = null))
      this.close()
    }
  }

  private open({ account, place, desk }: OpenedFor) {
    const { chat = null, assistant: access = null } = place.view ?? {}
    const assistant = new Assistant({
      api: assistantApi(account),
      remembered: { chat, assistant: access },
      ...trying(() => readLeftover(account)),
      remember: (change) => place.move(change),
      newId: randomUUID,
      context: new SeenContext(() => this.about?.() ?? desk.seen()),
      openScreen: (screen) => {
        // Who has closed the chat meanwhile does something else now.
        if (this.isShown) desk.openScreen(screen, this.close)
      },
    })
    const stop = assistant.start()
    // The system may end the app in the background at any moment, and tells nobody of it.
    const keep = () => void trying(() => keepLeftover(account, assistant.chat.leftover))
    const leaving = AppState.addEventListener('change', (state) => {
      if (state !== 'active') keep()
    })
    // The service may take the message before the system stops the app: then it is no draft any more.
    const unkeep = reaction(
      () => assistant.chat.leftover,
      () => {
        if (AppState.currentState !== 'active') keep()
      },
    )
    // Another device or the team may have changed the access meanwhile, or gone on with the chat.
    const unfollow = onReturn(() => {
      void assistant.refresh()
      void assistant.chat.catchUp()
    })
    runInAction(() => (this.assistant = assistant))
    return () => {
      leaving.remove()
      unkeep()
      unfollow()
      stop()
      keep()
    }
  }
}
