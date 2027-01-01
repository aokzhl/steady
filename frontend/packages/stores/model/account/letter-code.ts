import type { CodeAnswer, ProviderProblem } from '@steady/native-session/provider'
import { makeObservable, observable, observableRef, runInAction } from 'mobx'
import type { ProblemTexts } from './sign-in-texts.ts'

/** sso sends one code a minute. */
const minute = 60

/** A letter with a code that a step waits for: when to ask for one more, and what is wrong with the last. */
export class LetterCode {
  /** Whether sso has sent the letter of the last request. If not, an earlier code may still be good. */
  sent = false
  /** When sso sends the next one, in milliseconds since the epoch. */
  resendAt = 0
  /** `code` is about the field, `form` about the whole step. */
  problem: { field: 'code' | 'form'; text: string } | null = null
  private readonly texts: ProblemTexts

  constructor(texts: ProblemTexts) {
    this.texts = texts
    makeObservable(this, { sent: observable, resendAt: observable, problem: observableRef })
  }

  reset() {
    runInAction(() => {
      this.sent = false
      this.resendAt = 0
      this.problem = null
    })
  }

  forgetProblem() {
    runInAction(() => (this.problem = null))
  }

  /** A new request: the last one tells nothing any more. */
  asks() {
    runInAction(() => {
      this.sent = false
      this.problem = null
    })
  }

  answered(answer: CodeAnswer) {
    if (answer.step === 'failed') return this.fail(answer.reason)
    runInAction(() => {
      this.sent = answer.step === 'sent'
      const seconds = answer.step === 'wait' ? answer.seconds : minute
      this.resendAt = Date.now() + seconds * 1000
    })
  }

  fail(reason: ProviderProblem) {
    const text = this.texts[reason]
    const field = reason === 'wrong_code' || reason === 'too_many_attempts' ? 'code' : 'form'
    runInAction(() => (this.problem = text === null ? null : { field, text }))
  }
}
