import type { components } from '@steady/native-session/assistant'
import type { AskedChange, TaskEdit } from '@steady/task-sync'
import { mostProposed } from '@steady/task-sync/proposal'
import { inboxProject } from '@steady/task-sync/time-report'
import { z } from 'zod'

// The functions of the model that change tasks which are there already. They only read what it asks: the space finds
// the tasks by their names, tells what is wrong and gives the card what the tasks are now.

type Schemas = components['schemas']

/** A function that a card waits for the person with. */
export type ProposingFunction = { kind: 'proposes'; read: (input: unknown) => AskedChange }

/** What the model writes to take a value away: null, which it may write for any field, leaves the value alone. */
export const none = 'none'
const id = z.uuid()
const names = z.array(z.string()).min(1).max(mostProposed)
const text = z.string().nullable().default(null)
const labels = z.array(id).max(50).nullable().default(null)
const priorities = ['highest', 'high', 'medium', 'low', 'lowest'] as const
const marks = ['done', 'open', 'skipped'] as const

const proposeChanges = z.strictObject({
  changes: z
    .array(
      z.strictObject({
        ...{ ids: names, title: text, day: text, time: text },
        project: z
          .union([id, z.literal(inboxProject)])
          .nullable()
          .default(null),
        priority: z
          .enum([...priorities, none])
          .nullable()
          .default(null),
        ...{ add_labels: labels, remove_labels: labels, note: text, add_to_note: text },
        mark: z.enum(marks).nullable().default(null),
      } satisfies Record<keyof Schemas['TaskChange'], z.ZodType>),
    )
    .min(1)
    .max(mostProposed),
} satisfies Record<keyof Schemas['ProposeChanges'], z.ZodType>)
type AskedValues = z.infer<typeof proposeChanges>['changes'][number]

const proposeSubtasks = z.strictObject({
  ...{ task: z.string(), titles: z.array(z.string()).min(1).max(mostProposed) },
} satisfies Record<keyof Schemas['ProposeSubtasks'], z.ZodType>)
const proposeDelete = z.strictObject({ tasks: names } satisfies Record<
  keyof Schemas['ProposeDelete'],
  z.ZodType
>)

/** The values the model has named. */
function editOf({ ids: _ids, ...values }: AskedValues): TaskEdit {
  const { project, priority, add_labels: adds, remove_labels: removes, mark, title } = values
  const taken = <Name extends 'day' | 'time' | 'note'>(name: Name) =>
    values[name] === null ? {} : { [name]: values[name] === none ? null : values[name] }
  return {
    ...(title !== null && { title }),
    ...{ ...taken('day'), ...taken('time'), ...taken('note') },
    ...(project !== null && { project: project === inboxProject ? null : project }),
    ...(priority !== null && { priority: priority === none ? null : priority }),
    ...(adds?.length && { add_labels: adds }),
    ...(removes?.length && { remove_labels: removes }),
    ...(values.add_to_note?.trim() && { add_to_note: values.add_to_note }),
    ...(mark !== null && { mark }),
  }
}

export const editingFunctions = {
  propose_changes: {
    kind: 'proposes',
    read(input) {
      const { changes } = proposeChanges.parse(input)
      const tasks = changes.flatMap((change) =>
        [...new Set(change.ids)].map((task) => ({ task, edit: editOf(change) })),
      )
      return { kind: 'edit', tasks }
    },
  },
  propose_subtasks: {
    kind: 'proposes',
    read: (input) => ({ kind: 'subtasks', ...proposeSubtasks.parse(input) }),
  },
  propose_delete: {
    kind: 'proposes',
    read: (input) => ({ kind: 'delete', ...proposeDelete.parse(input) }),
  },
} satisfies Record<string, ProposingFunction>

const applied = z.literal('applied')
const named = z.array(z.object({ id, title: z.string() }))
/** What the service keeps as the decision about such a change, see `proposalResult`. */
export const editingResults = [
  z.object({
    status: applied,
    changed: z.array(
      z.object({
        ...{ id: z.string(), title: z.string() },
        day: z.string().nullable().exactOptional(),
        time: z.string().nullable().exactOptional(),
        project: id.nullable().exactOptional(),
        priority: z.enum(priorities).nullable().exactOptional(),
        add_labels: z.array(id).exactOptional(),
        remove_labels: z.array(id).exactOptional(),
        note: z.string().nullable().exactOptional(),
        add_to_note: z.string().exactOptional(),
        mark: z.enum(marks).exactOptional(),
      } satisfies Record<keyof Schemas['ChangedTask'], z.ZodType>),
    ),
  } satisfies Record<keyof Schemas['TasksChanged'], z.ZodType>),
  z.object({
    ...{ status: applied, parent: z.object({ id, title: z.string() }), added: named },
  } satisfies Record<keyof Schemas['SubtasksAdded'], z.ZodType>),
  z.object({ status: applied, deleted: named } satisfies Record<
    keyof Schemas['TasksDeleted'],
    z.ZodType
  >),
] as const
