import type { SpaceStore } from '@steady/stores'
import type { OpenList } from './open-list'
import type { SpaceOpening } from '../../commons/model/space-opening'
import type { TaskCommands } from '../../commons/model/task-commands'
import type { TaskRows } from './task-rows'
import type { TimeTools } from '../../commons/model/time-tools'

/** What the open list needs of the open space. */
export type ListSpace = {
  readonly stores: SpaceStore
  readonly opening: SpaceOpening
  readonly list: OpenList
  readonly rows: TaskRows
  readonly commands: TaskCommands
  readonly tools: TimeTools
  /** Moves the focus to the list, as from a row that is gone. */
  readonly focusList: () => void
}
