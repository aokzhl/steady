import { action, computed, makeObservable, observable, observableRef } from 'mobx'

/**
 * What the panel at the right of the window shows: the details of a task or the new one, or the Assistant.
 * Without the Assistant the pages show the details by themselves; an open one shares the panel with them.
 */
export class SidePanel {
  /** Whether the Assistant is open, in front of the details or behind them. */
  isAssistantOpen = false
  /** Counts the requests of the user to type to the Assistant; one that only comes back takes no focus. */
  focusRequest = 0
  private front: 'details' | 'assistant' = 'assistant'
  /** Opens the details the page has; null while it has none. */
  private details: (() => void) | null = null

  constructor() {
    makeObservable<this, 'front' | 'details'>(this, {
      ...{
        focusRequest: observable,
        isAssistantOpen: observable,
        front: observable,
        details: observableRef,
      },
      ...{ isAssistantShown: computed, hasDetails: computed },
      ...{ toggleAssistant: action, showAssistant: action, closeAssistant: action },
      ...{ bringDetailsForward: action, detailsGone: action, offerDetails: action },
    })
  }

  get isAssistantShown() {
    return this.isAssistantOpen && this.front === 'assistant'
  }
  get hasDetails() {
    return this.details !== null
  }

  readonly toggleAssistant = () => {
    if (this.isAssistantShown) this.closeAssistant()
    else this.showAssistant()
  }
  readonly showAssistant = () => {
    this.isAssistantOpen = true
    this.front = 'assistant'
    this.focusRequest += 1
  }
  readonly closeAssistant = () => {
    this.isAssistantOpen = false
  }

  /** The user opened a task or the form of a new one: it shows in front. */
  readonly bringDetailsForward = () => {
    this.front = 'details'
  }
  /** The details are closed: the Assistant is not hidden behind an empty place. */
  readonly detailsGone = () => {
    this.front = 'assistant'
  }
  /** «Детали» of the panel. */
  readonly chooseDetails = () => {
    this.details?.()
    this.bringDetailsForward()
  }
  /** The page tells what «Детали» opens. */
  readonly offerDetails = (open: (() => void) | null) => {
    this.details = open
  }
}
