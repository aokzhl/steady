import type { SpaceApi } from '@steady/stores'
import {
  archiveProject,
  createLabel,
  createProject,
  deleteLabel,
  renameLabel,
  renameProject,
  restoreProject,
  setProjectColor,
  undoDeleteLabel,
  watchLabels,
  watchProjects,
} from '@/shared/api'

/** The space of `scope` in main, for the stores of the window. */
export const spaceApi = (scope: string): SpaceApi => ({
  projects: {
    watch: (listener) => watchProjects(scope, listener),
    create: (name) => createProject(scope, name),
    rename: (project, name, basedOn) => renameProject(scope, project, name, basedOn),
    setColor: (project, color) => setProjectColor(scope, project, color),
    archive: (project) => archiveProject(scope, project),
    restore: (project) => restoreProject(scope, project),
  },
  labels: {
    watch: (listener) => watchLabels(scope, listener),
    create: (name) => createLabel(scope, name),
    rename: (label, name, basedOn) => renameLabel(scope, label, name, basedOn),
    remove: (label) => deleteLabel(scope, label),
    undoRemove: (deleted) => undoDeleteLabel(scope, deleted),
  },
})
