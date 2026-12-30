import type { components } from '@steady/native-session/assistant'
import type { AskedCatalogChange } from '@steady/task-sync'
import { projectColors } from '@steady/task-sync/project'
import { catalogActions, mostProposed } from '@steady/task-sync/proposal'
import { z } from 'zod'
import { none, type ProposingFunction } from './editing-functions.ts'
import { repeat } from './repeat.ts'

// The functions of the model that change projects, labels and the repeat of a task (#339). As the ones that change
// tasks they only read what it asks: the space finds what is meant, and tells what is wrong.

type Schemas = components['schemas']

const id = z.uuid()
const action = z.enum(catalogActions)
const colors = projectColors.filter((color) => color !== null)
const text = z.string().nullable().default(null)

const change = z
  .strictObject({
    ...{ action, id: text, name: text },
    color: z
      .enum([...colors, none])
      .nullable()
      .default(null),
  } satisfies Record<keyof Schemas['CatalogChange'], z.ZodType>)
  .refine(({ action: asked, color }) => asked !== 'recolor_project' || color !== null, {
    ...{ path: ['color'], message: 'Назови цвет; none – без цвета.' },
  })
  .transform(({ id: target, color, ...asked }): AskedCatalogChange => ({
    ...{ ...asked, target, color: color === none ? null : color },
  }))
const proposeCatalog = z.strictObject({
  changes: z.array(change).min(1).max(mostProposed),
} satisfies Record<keyof Schemas['ProposeCatalog'], z.ZodType>)

const proposeRepeat = z.strictObject({
  ...{ task: z.string(), repeat: repeat.nullable().default(null) },
  ...{ ends: z.boolean().default(false), from_day: text, time: text },
} satisfies Record<keyof Schemas['ProposeRepeat'], z.ZodType>)

export const catalogFunctions = {
  propose_catalog: {
    kind: 'proposes',
    read: (input) => ({ kind: 'catalog', ...proposeCatalog.parse(input) }),
  },
  propose_repeat: {
    kind: 'proposes',
    read(input) {
      const { from_day: from, time, ...asked } = proposeRepeat.parse(input)
      return {
        ...{ kind: 'repeat', ...asked, from },
        // Null, which it may write for any field, leaves the time alone.
        time: time === null ? undefined : time === none ? null : time,
      }
    },
  },
} satisfies Record<string, ProposingFunction>

const applied = z.literal('applied')
/** What the service keeps as the decision about such a change, see `proposalResult`. */
export const catalogResults = [
  z.object({
    status: applied,
    catalog: z.array(
      z.object({
        ...{ action, id, name: z.string(), color: z.enum(colors).nullable().exactOptional() },
      } satisfies Record<keyof Schemas['ChangedEntity'], z.ZodType>),
    ),
  } satisfies Record<keyof Schemas['CatalogChanged'], z.ZodType>),
  z.object({
    status: applied,
    repeated: z.object({
      ...{ id, title: z.string(), repeat: repeat.nullable() },
      ...{ from_day: z.string(), time: z.string().nullable() },
    } satisfies Record<keyof Schemas['RepeatedTask'], z.ZodType>),
  } satisfies Record<keyof Schemas['RepeatChanged'], z.ZodType>),
] as const
