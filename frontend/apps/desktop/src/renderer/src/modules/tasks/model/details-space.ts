import type { SpaceStore } from '@steady/stores'
import type { DetailsStore } from './details'
import type { SpaceOpening } from './space-opening'
import type { TaskCommands } from './task-commands'
import type { TimeTools } from './time-tools'

/** What the details of a task need of the open space. */
export type DetailsSpace = {
  readonly stores: SpaceStore
  readonly opening: SpaceOpening
  readonly details: DetailsStore
  readonly commands: TaskCommands
  readonly tools: TimeTools
}
