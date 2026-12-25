import type { SpaceStore } from '@steady/stores'
import type { LabelListItem, ProjectListItem, TaskLabel } from '@/shared/api'

// The projects and the labels for the screens that are not on the stores yet: plain data, which they
// may read without being observers. A screen that moves to the stores takes `useProjects` instead.

export type KnownProjects = {
  /** Every project in order, archived ones too; null until they are known. */
  all: readonly ProjectListItem[] | null
  /** The ones to offer for a task. */
  offered: readonly ProjectListItem[]
  find: (id: string | null) => ProjectListItem | null
  /** What to tell about the last command if it failed. */
  failure: string | null
}

export type KnownLabels = {
  /** Every label in order; null until they are known. */
  all: readonly LabelListItem[] | null
  offered: readonly LabelListItem[]
  find: (id: string | null) => LabelListItem | null
  /** Creates a label for a task, or gives the one with this name. */
  create: (name: string) => Promise<TaskLabel>
  failure: string | null
}

/** What of the stores shows now. Call it in an observer. */
export const knownLists = ({
  projects,
  labels,
}: Pick<SpaceStore, 'projects' | 'labels'>): { projects: KnownProjects; labels: KnownLabels } => ({
  projects: {
    all: projects.data,
    offered: projects.offered,
    find: (id) => projects.find(id)?.data ?? null,
    failure: projects.problem?.text ?? null,
  },
  labels: {
    all: labels.data,
    offered: labels.offered,
    find: (id) => labels.find(id)?.data ?? null,
    create: (name) => labels.create(name),
    failure: labels.problem?.text ?? null,
  },
})
