import type { LabelListItem, ProjectListItem } from '@steady/task-sync'
import type { PhoneStore } from '@/modules/space'

// The projects and the labels for the screens that are not on the stores yet: plain data, which they may
// read without being observers.

export type KnownLists = {
  /** Every project in order, the archived ones too; null until they are read. */
  projects: { all: readonly ProjectListItem[] | null }
  /** Every label in order; null until they are read. */
  labels: { all: readonly LabelListItem[] | null }
}

/** What of the stores shows now. Call it in an observer. */
export const knownLists = ({
  projects,
  labels,
}: Pick<PhoneStore, 'projects' | 'labels'>): KnownLists => ({
  projects: { all: projects.data },
  labels: { all: labels.data },
})
