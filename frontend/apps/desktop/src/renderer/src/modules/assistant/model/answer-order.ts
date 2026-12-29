/** A part of an answer, by what it shows. */
export type AnswerPart = 'text' | 'report' | 'other'

/**
 * The order the parts of an answer show in, by their places. The model counts a report before it can tell what it
 * means, and the user reads the meaning first: a report waits for the words after it, and while the answer
 * `isWritten` it does not show without them, or they would push it down.
 */
export function answerOrder(parts: readonly AnswerPart[], isWritten: boolean): number[] {
  const order: number[] = []
  let waiting: number[] = []
  parts.forEach((part, index) => {
    if (part === 'report') return waiting.push(index)
    order.push(index)
    if (part !== 'text') return
    order.push(...waiting)
    waiting = []
  })
  return isWritten ? order : [...order, ...waiting]
}
