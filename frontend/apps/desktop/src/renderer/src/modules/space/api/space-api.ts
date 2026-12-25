import type { SpaceApi } from '@steady/stores'
import {
  adjustSession,
  archiveProject,
  changeSession,
  createLabel,
  createProject,
  deleteLabel,
  deleteTask,
  discardRefusedTask,
  moveTask,
  readViewState,
  renameLabel,
  renameProject,
  renameTask,
  resetCycle,
  restoreProject,
  restoreTask,
  savePomodoroPlan,
  saveSession,
  saveViewState,
  setProfileName,
  setProjectColor,
  setTaskCompleted,
  setTaskLabel,
  setTaskPriority,
  setTaskProject,
  setTaskSchedule,
  setTaskSkipped,
  startSession,
  undoDeleteLabel,
  watchLabels,
  watchPomodoroSettings,
  watchProfile,
  watchProjects,
  watchSession,
} from '@/shared/api'

/** The space of `scope` in main, for the stores of the window. */
export const spaceApi = (scope: string): SpaceApi => ({
  // The screens of the tasks still follow theirs by themselves, so only the rest comes here. With them
  // main will send one snapshot of `TaskSpace.watchSpace` instead.
  watch(_request, listener) {
    const stops = [
      watchProjects(scope, (projects) => listener(projects && { projects })),
      watchLabels(scope, (labels) => listener(labels && { labels })),
    ]
    return () => stops.forEach((stop) => stop())
  },
  projects: {
    create: (name) => createProject(scope, name),
    rename: (project, name, basedOn) => renameProject(scope, project, name, basedOn),
    setColor: (project, color) => setProjectColor(scope, project, color),
    archive: (project) => archiveProject(scope, project),
    restore: (project) => restoreProject(scope, project),
  },
  labels: {
    create: (name) => createLabel(scope, name),
    rename: (label, name, basedOn) => renameLabel(scope, label, name, basedOn),
    remove: (label) => deleteLabel(scope, label),
    undoRemove: (deleted) => undoDeleteLabel(scope, deleted),
  },
  tasks: {
    renameTask: (task, title, basedOn) => renameTask(scope, task, title, basedOn),
    setPriority: (task, priority) => setTaskPriority(scope, task, priority),
    setTaskProject: (task, project) => setTaskProject(scope, task, project),
    setTaskLabel: (task, label, given) => setTaskLabel(scope, task, label, given),
    deleteTask: (task, options) => deleteTask(scope, task, options?.stopSession ?? false),
    restoreTask: (task) => restoreTask(scope, task),
    discardRefused: (task) => discardRefusedTask(scope, task),
    setCompleted: (occurrence, completed) => setTaskCompleted(scope, occurrence, completed),
    setSkipped: (occurrence, skipped) => setTaskSkipped(scope, occurrence, skipped),
    setSchedule: (occurrence, schedule, basedOn) =>
      setTaskSchedule(scope, occurrence, schedule, basedOn ?? {}),
    moveTask: (move) => moveTask(scope, move),
  },
  focus: {
    watchSession: (listener) => watchSession(scope, listener),
    watchSettings: (listener) => watchPomodoroSettings(scope, listener),
    startSession: (tool, occurrence, launch) => startSession(scope, tool, occurrence, launch),
    changeSession: (session, action) => changeSession(scope, session, action),
    adjustSession: (session, minutes) => adjustSession(scope, session, minutes),
    saveSession: () => saveSession(scope),
    savePlan: (plan) => savePomodoroPlan(scope, plan),
    resetCycle: () => resetCycle(scope),
  },
  profile: {
    watch: (listener) => watchProfile(scope, listener),
    setName: (name, basedOn) => setProfileName(scope, name, basedOn),
  },
  place: {
    readViewState: () => readViewState(scope),
    saveViewState: (change) => saveViewState(scope, change),
  },
})
