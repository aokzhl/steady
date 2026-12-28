import type {
  LabelListItem,
  ListedRecord,
  MovedOccurrence,
  OccurrenceRecord,
  PomodoroSettings,
  Profile,
  ProjectListItem,
  SpaceRequest,
  SpaceSnapshot,
  TaskOccurrence,
  TaskRecord,
  ViewState,
} from '@steady/task-sync'
import { firstView } from '@steady/task-sync/view-state'
import { vi } from 'vitest'
import { SpaceStore, type SpaceApi, type SpacePorts, type SpaceUpdate } from '../index.ts'

export const today = '2026-12-23'

export const project = (
  id: string,
  name: string,
  more: Partial<ProjectListItem> = {},
): ProjectListItem => ({
  ...{ id, name, color: null, archived: false, createdAt: null, open: 0 },
  ...{ delivery: { state: 'local' }, revisions: { name: 1 } },
  ...more,
})
export const label = (
  id: string,
  name: string,
  more: Partial<LabelListItem> = {},
): LabelListItem => ({
  ...{ id, name, color: null, createdAt: null },
  ...{ delivery: { state: 'local' }, revisions: { name: 1 } },
  ...more,
})
export const task = (id: string, title: string, more: Partial<TaskRecord> = {}): TaskRecord => ({
  ...{ id, title, priority: null, projectId: null, labelIds: [] },
  ...more,
})
export const occurrence = (
  id: string,
  taskId: string,
  more: Partial<OccurrenceRecord> = {},
): OccurrenceRecord => ({
  ...{ id, taskId, completed: false, completedAt: null, skipped: false },
  ...{ scheduledOn: today, plannedTime: null, deletedAt: null, delivery: { state: 'local' } },
  ...{ series: null, ended: null, parent: null },
  ...more,
})
export const row = (id: string, more: Partial<ListedRecord> = {}): ListedRecord => ({
  ...{ id, children: [], progress: null, contextOnly: false, keptForChildren: false },
  group: { kind: 'project', project: null },
  ...more,
})
export const snapshot = (more: Partial<SpaceSnapshot> = {}): SpaceSnapshot => ({
  ...{ projects: [], labels: [], tasks: [], occurrences: [] },
  ...{ list: null, hasMore: false, calendar: null, details: null, empty: false },
  counts: { all: 0, today: 0, tomorrow: 0, next7: 0, inbox: 0 },
  ...more,
})

/** A space whose records the test sends itself, with every command done at once. */
export function createFakeSpace({
  view = firstView,
  ...ports
}: { view?: ViewState } & Partial<Pick<SpacePorts, 'hold' | 'keepsList'>> = {}) {
  const listeners = new Set<(update: SpaceUpdate | null) => void>()
  const requests: SpaceRequest[] = []
  let sendSession: Parameters<SpaceApi['focus']['watchSession']>[0] = () => {}
  let sendSettings: (settings: PomodoroSettings | null) => void = () => {}
  let sendProfile: (profile: Profile | null) => void = () => {}
  let clock = 0
  const done = () => vi.fn(async (..._args: unknown[]) => {})
  const api = {
    watch(request, listener) {
      requests.push(request)
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    projects: {
      ...{ create: done(), rename: done(), setColor: done(), archive: done(), restore: done() },
    },
    labels: {
      create: vi.fn(async (name: string) => label('urgent', name)),
      rename: done(),
      remove: vi.fn(async () => ({ label: 'urgent', tasks: ['task'] })),
      undoRemove: done(),
    },
    tasks: {
      ...{ renameTask: done(), setPriority: done(), setTaskProject: done(), setTaskLabel: done() },
      ...{ deleteTask: done(), restoreTask: done(), discardRefused: done() },
      ...{ setCompleted: done(), setSkipped: done() },
      setSchedule: vi.fn(async (): Promise<TaskOccurrence | null> => null),
      moveTask: vi.fn(async (move: MovedOccurrence) => move),
    },
    focus: {
      watchSession(listener) {
        sendSession = listener
        return () => (sendSession = () => {})
      },
      watchSettings(listener) {
        sendSettings = listener
        return () => (sendSettings = () => {})
      },
      ...{ startSession: done(), changeSession: done(), adjustSession: done() },
      ...{ saveSession: done(), savePlan: done(), resetCycle: done() },
      saveTaskPlan: done(),
    },
    profile: {
      watch(listener) {
        sendProfile = listener
        return () => (sendProfile = () => {})
      },
      setName: done(),
    },
    place: { readViewState: vi.fn(async () => view), saveViewState: done() },
  } satisfies SpaceApi
  const space = new SpaceStore(api, {
    hold: () => () => {},
    projectGone: 'Проекта больше нет.',
    today,
    monotonic: () => ++clock,
    ...ports,
  })
  return {
    space,
    api,
    requests,
    send: (update: SpaceUpdate | null) => listeners.forEach((listener) => listener(update)),
    sendSession: (read: Parameters<typeof sendSession>[0]) => sendSession(read),
    sendSettings: (settings: PomodoroSettings | null) => sendSettings(settings),
    sendProfile: (profile: Profile | null) => sendProfile(profile),
  }
}
