import { getToolName, isToolUIPart, type UIMessage } from 'ai/ui'
import type { CallResult, FunctionCall } from './assistant-api.ts'

// The calls of functions among the parts of a message, as the package `ai` keeps them.

type Part = UIMessage['parts'][number]
type CallPart = Extract<Part, { toolCallId: string }>

/** The functions the service carries out itself: what they gave is its own, and it takes none of it back. */
const ofService: ReadonlySet<string> = new Set(['search_notes'])

const isAnswered = (part: Part): part is CallPart =>
  isToolUIPart(part) && (part.state === 'output-available' || part.state === 'output-error')

export const isOfService = ({ name }: Pick<FunctionCall, 'name'>) => ofService.has(name)
const isAnsweredHere = (part: Part) => isAnswered(part) && !ofService.has(getToolName(part))

/** A call with what the model has been given for it. */
export type AnsweredCall = { call: FunctionCall; result: CallResult }

export type CallsOfMessage = {
  /** The ones that wait for a result. */
  open: FunctionCall[]
  /** The ones the model has a result of. */
  answered: AnsweredCall[]
}

export function callsOf({ id, parts }: UIMessage): CallsOfMessage {
  const calls: CallsOfMessage = { open: [], answered: [] }
  for (const part of parts) {
    if (!isToolUIPart(part)) continue
    const { toolCallId: call, input } = part
    const known = { message: id, call, name: getToolName(part), input }
    if (part.state === 'input-available') calls.open.push(known)
    if (part.state === 'output-available') {
      const { output } = part
      calls.answered.push({ call: { ...known, output }, result: { call, output } })
    }
    if (part.state === 'output-error')
      calls.answered.push({ call: known, result: { call, error: part.errorText } })
  }
  return calls
}

/** The message with the results the model is given now. */
export function withResults(message: UIMessage, results: readonly CallResult[]): UIMessage {
  const parts = message.parts.map((part): Part => {
    const result = isToolUIPart(part) && results.find(({ call }) => call === part.toolCallId)
    if (!result) return part
    const { type, toolCallId, input } = part as CallPart
    const known = { type, toolCallId, input }
    return (
      'error' in result
        ? { ...known, state: 'output-error', errorText: result.error }
        : { ...known, state: 'output-available', output: result.output }
    ) as Part
  })
  return { ...message, parts }
}

/**
 * The message up to the last results of the client: without what a reply that went on from them has written, which is tried again.
 * Null for a message without results.
 */
export function upToResults(message: UIMessage): UIMessage | null {
  const last = message.parts.map(isAnsweredHere).lastIndexOf(true)
  return last < 0 ? null : { ...message, parts: message.parts.slice(0, last + 1) }
}

/** Whether the model has written words since the last results, so that what it shows now has them. */
export function hasWordsSinceResults({ parts }: UIMessage): boolean {
  const last = parts.map(isAnswered).lastIndexOf(true)
  return parts.slice(last + 1).some((part) => part.type === 'text' && part.text.trim() !== '')
}

/** The function whose call ends the message; null when words end it. */
export function lastCall({ parts }: UIMessage): Pick<FunctionCall, 'name' | 'input'> | null {
  const last = parts.filter((part) => part.type !== 'step-start').at(-1)
  return last && isToolUIPart(last) ? { name: getToolName(last), input: last.input } : null
}
