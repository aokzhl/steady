import type { components, webhooks } from '@steady/native-session/assistant'
import type { FunctionCall, OpenedCall, ProposalDecision } from '@steady/stores/assistant-api'
import type {
  AssistantReads,
  ProposalAnswer,
  ProposalCommands,
  ProposalResult,
  Repeat,
  SettingsValues,
} from '@steady/task-sync'
import { mostProposed, proposalId, themes, timerActions } from '@steady/task-sync/proposal'
import { localDay } from '@steady/task-sync/task-list'
import { z } from 'zod'
import { editingFunctions, editingResults, type ProposingFunction } from './editing-functions'
import { FunctionProblem } from './function-problem'
import {
  readingFunctions,
  type AskingFunction,
  type HeardFunction,
  type RunningFunction,
} from './reading-functions'

/** The open space of the account, as far as the functions need it. */
export type FunctionSpace = AssistantReads & ProposalCommands

/**
 * A function of the model. The service describes it (`functions.py`), and `functions` below does not compile until
 * the new one is here. One that `runs` gives its result at once, one that `asks` has it in the next message, and one
 * that `proposes` reads the change that a card shows and the person decides about. One that is `heard` the service
 * has carried out itself.
 */
type ClientFunction = RunningFunction | AskingFunction | HeardFunction | ProposingFunction

type Schemas = components['schemas']

const repeat = z
  .strictObject({
    kind: z.enum(['daily', 'weekdays', 'days', 'weekly']),
    days: z.array(z.int().min(1).max(7)).max(7).default([]),
  } satisfies Record<keyof Schemas['Repeat'], z.ZodType>)
  .transform(({ kind, days }): Repeat => (kind === 'days' ? { kind, days } : { kind }))
const id = z.uuid()

// The space tells what is wrong in the values, in words the model understands.
const proposeCreate = z.strictObject({
  tasks: z
    .array(
      z.strictObject({
        title: z.string(),
        day: z.string().nullable().default(null),
        time: z.string().nullable().default(null),
        project: id.nullable().default(null),
        labels: z.array(id).max(50).default([]),
        repeat: repeat.nullable().default(null),
        subtasks: z.array(z.string()).max(50).default([]),
      } satisfies Record<keyof Schemas['NewTask'], z.ZodType>),
    )
    .min(1)
    .max(mostProposed),
} satisfies Record<keyof Schemas['ProposeCreate'], z.ZodType>)

const tool = z.enum(['pomodoro', 'stopwatch'])
const proposeTimer = z.strictObject({
  ...{ action: z.enum(timerActions), tool: tool.nullable().default(null) },
  task: z.string().nullable().default(null),
} satisfies Record<keyof Schemas['ProposeTimer'], z.ZodType>)

const plan = {
  ...{ work: z.number(), short_break: z.number(), long_break: z.number() },
  ...{ intervals: z.number(), long_break_after: z.number() },
  ...{ auto_break: z.boolean(), auto_next: z.boolean() },
} satisfies Record<keyof Schemas['PlanValues'], z.ZodType>
const settings = z
  .strictObject({
    profile_name: z.string().nullable(),
    theme: z.enum(themes),
    ...plan,
  } satisfies Record<keyof Schemas['SettingsValues'], z.ZodType>)
  .partial()
/** The settings the model has named: it may write the others as null. */
const named = (input: unknown) =>
  typeof input === 'object' && input !== null
    ? Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null))
    : input

const functions: Record<keyof webhooks | 'search_notes', ClientFunction> = {
  ...readingFunctions,
  ...editingFunctions,
  propose_create: {
    kind: 'proposes',
    read: (input) => {
      const { tasks } = proposeCreate.parse(input)
      // A repeat without a day begins today, as in «Расписание».
      const today = localDay(new Date())
      return {
        kind: 'create',
        tasks: tasks.map((task) => (task.repeat ? { ...task, day: task.day ?? today } : task)),
      }
    },
  },
  propose_timer: {
    kind: 'proposes',
    read: (input) => ({ kind: 'timer', ...proposeTimer.parse(input) }),
  },
  propose_settings: {
    kind: 'proposes',
    read: (input) => ({
      kind: 'settings',
      values: settings.parse(named(input)) as SettingsValues,
    }),
  },
}

/** What the service keeps as the decision about a Proposal: a client of this account has written it. */
const proposalResult = z.union([
  z.object({
    status: z.literal('applied'),
    tasks: z.array(
      z.object({
        ...{ id, title: z.string(), day: z.string().nullable(), time: z.string().nullable() },
        ...{ project: id.nullable(), labels: z.array(id), repeat: repeat.nullable() },
        subtasks: z.array(z.object({ id, title: z.string() })),
      } satisfies Record<keyof Schemas['CreatedTask'], z.ZodType>),
    ),
  } satisfies Record<keyof Schemas['TasksCreated'], z.ZodType>),
  ...editingResults,
  z.object({
    status: z.literal('applied'),
    timer: z.object({
      ...{ action: z.enum(timerActions), tool, task: z.string().nullable() },
      ...{ title: z.string().nullable(), project: id.nullable(), plan: z.object(plan).nullable() },
    } satisfies Record<keyof Schemas['TimerUsed'], z.ZodType>),
  } satisfies Record<keyof Schemas['TimerApplied'], z.ZodType>),
  z.object({ status: z.literal('applied'), settings } satisfies Record<
    keyof Schemas['SettingsApplied'],
    z.ZodType
  >),
  z.object({
    ...{ status: z.literal('cancelled'), closed_by_message: z.boolean().default(false) },
  } satisfies Record<keyof Schemas['Cancelled'], z.ZodType>),
])

const readHeard = (output: unknown): ProposalResult | null =>
  (proposalResult.safeParse(output).data as ProposalResult | undefined) ?? null

const functionOf = (name: string): ClientFunction | null =>
  Object.hasOwn(functions, name) ? functions[name as keyof typeof functions] : null

const idOf = ({ message, call }: FunctionCall) => proposalId(message, call)

/** Works with the arguments the model wrote: it is told which of them are wrong. */
async function readInput<T>(read: () => T | Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (error) {
    if (error instanceof z.ZodError) throw new FunctionProblem(z.prettifyError(error))
    throw error
  }
}

async function open(space: FunctionSpace, call: FunctionCall): Promise<OpenedCall> {
  const { name, input, output } = call
  const isAnswered = output !== undefined
  const known = functionOf(name)
  if (known === null) throw new FunctionProblem(`Функции ${name} нет в этой версии Steady.`)
  if (known.kind === 'asks') return readInput(() => known.read(input))
  if (known.kind === 'heard') return { kind: 'answered', result: null, ...known.told(output) }
  if (known.kind === 'runs') {
    const { told = () => ({}), isLast } = known
    if (isAnswered) return { kind: 'answered', result: null, ...told(input, output) }
    const { output: result, opens } = await readInput(() => known.run(space, input))
    return {
      ...{ kind: 'answered', result: { call: call.call, output: result }, ...told(input, result) },
      ...(opens && { opens }),
      ...(isLast && { isLast }),
    }
  }
  const change = await readInput(() => known.read(input))
  const heard = readHeard(output)
  if (isAnswered && heard === null) return { kind: 'answered', result: null }
  const proposal = idOf(call)
  const state = await space.readProposal(proposal, heard)
  if (state.version === 0 && state.result === null) {
    const problems = await space.checkChange(proposal, change)
    // The session and the settings are of this Mac, and a task may not have come from another one yet: the card may
    // wait there.
    if (problems.length > 0 && change.kind !== 'create' && !call.isAskedHere)
      return { kind: 'answered', result: null }
    if (problems.length > 0) throw new FunctionProblem(problems.join('\n'))
  }
  const shown = await space.showChange(proposal, change, state)
  return shown ? { kind: 'proposed', change: shown, state } : { kind: 'answered', result: null }
}

/** Carries a call out, or tells what it proposes. */
export async function openCall(space: FunctionSpace, call: FunctionCall): Promise<OpenedCall> {
  try {
    return await open(space, call)
  } catch (error) {
    if (!(error instanceof FunctionProblem)) throw error
    if (call.output !== undefined) return { kind: 'answered', result: null }
    const { told, isLast } = { told: undefined, isLast: undefined, ...functionOf(call.name) }
    return {
      ...{ kind: 'answered', result: { call: call.call, error: error.message } },
      // Its tasks may have gone since it was shown: the card stays.
      ...told?.(call.input, undefined),
      ...(isLast && { isLast }),
    }
  }
}

/** Carries out what the person has decided about a Proposal. */
export async function decide(
  space: FunctionSpace,
  call: FunctionCall,
  decision: ProposalDecision,
): Promise<ProposalAnswer> {
  if (functionOf(call.name)?.kind !== 'proposes') throw new Error('Здесь нечего решать.')
  const proposal = idOf(call)
  if (decision.kind === 'apply') return space.applyProposal(proposal, decision.change)
  if (decision.kind === 'undo') return space.undoProposal(proposal, readHeard(call.output))
  return { state: await space.declineProposal(proposal, decision) }
}

export const keepTold = (space: FunctionSpace, call: FunctionCall, version: number) =>
  space.keepTold(idOf(call), version)
