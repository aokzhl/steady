import type { SpaceApi } from '@steady/stores'
import { tasksFor, watchSpace } from '@/modules/task-space'

/** Logs why something was not written or read, as the screen tells only that it was not. */
const logged =
  <Args extends unknown[], Result>(what: string, run: (...args: Args) => Promise<Result>) =>
  async (...args: Args) => {
    try {
      return await run(...args)
    } catch (error) {
      console.error('Steady ' + what, error)
      throw error
    }
  }

/**
 * How long a month waits, in ms, when the user goes on before the last one was read: with thousands of
 * tasks a month nobody stops at would keep the phone busy.
 */
const rest = 200

/** Follows what the open screens ask for, one request at a time. */
function openSpaceWatch(owner: string): SpaceApi['watch'] {
  /** The first day of the month that is still being read; null without one. */
  let reading: string | null = null
  return (request, listener) => {
    const month = request.period?.from ?? null
    const waits = month !== null && reading !== null && reading !== month
    reading = month
    const tell = (update: Parameters<typeof listener>[0]) => {
      reading = null
      listener(update)
    }
    const start = () =>
      watchSpace(
        owner,
        (space, onError) => space.watchSpace(request, tell, onError),
        () => tell(null),
      )
    if (!waits) return start()
    let stop = () => {}
    const timer = setTimeout(() => {
      stop = start()
    }, rest)
    return () => {
      clearTimeout(timer)
      stop()
    }
  }
}

/**
 * The open file of `owner` for the stores. An owner that left, and a file being opened anew, refuse each
 * command, so every one of them is a promise.
 */
export const spaceApi = (owner: string): SpaceApi => ({
  watch: openSpaceWatch(owner),
  projects: {
    create: logged('name', async (name) => tasksFor(owner).createProject({ name })),
    rename: logged('name', async (project, name, basedOn) =>
      tasksFor(owner).renameProject(project, name, basedOn),
    ),
    setColor: async (project, color) => tasksFor(owner).setProjectColor(project, color),
    archive: async (project) => tasksFor(owner).archiveProject(project),
    restore: async (project) => tasksFor(owner).restoreProject(project),
  },
  labels: {
    create: logged('name', async (name) => tasksFor(owner).createLabel({ name })),
    rename: logged('name', async (label, name, basedOn) =>
      tasksFor(owner).renameLabel(label, name, basedOn),
    ),
    remove: async (label) => tasksFor(owner).deleteLabel(label),
    undoRemove: async (deleted) => tasksFor(owner).undoDeleteLabel(deleted),
  },
  tasks: {
    renameTask: async (task, title, basedOn) => tasksFor(owner).renameTask(task, title, basedOn),
    setPriority: async (task, priority) => tasksFor(owner).setPriority(task, priority),
    setTaskProject: async (task, project) => tasksFor(owner).setTaskProject(task, project),
    setTaskLabel: async (task, label, given) => tasksFor(owner).setTaskLabel(task, label, given),
    deleteTask: async (task, options) => tasksFor(owner).deleteTask(task, options),
    restoreTask: async (task) => tasksFor(owner).restoreTask(task),
    discardRefused: async (task) => tasksFor(owner).discardRefused(task),
    setCompleted: async (occurrence, completed) =>
      tasksFor(owner).setCompleted(occurrence, completed),
    setSkipped: async (occurrence, skipped) => tasksFor(owner).setSkipped(occurrence, skipped),
    setSchedule: async (occurrence, schedule, basedOn) =>
      tasksFor(owner).setSchedule(occurrence, schedule, basedOn),
    moveTask: async (move) => tasksFor(owner).moveTask(move),
  },
  focus: {
    watchSession: (listener) =>
      watchSpace(
        owner,
        (space, onError) => space.watchSession((session) => listener({ session }), onError),
        () => listener(null),
      ),
    watchSettings: (listener) =>
      watchSpace(
        owner,
        (space, onError) => space.watchPomodoroSettings(listener, onError),
        () => listener(null),
      ),
    startSession: logged('session', async (tool, occurrence, launch) =>
      tasksFor(owner).startSession({ tool, occurrence, ...launch }),
    ),
    changeSession: async (session, action) => tasksFor(owner).changeSession(session, action),
    adjustSession: async (session, minutes) => tasksFor(owner).adjustSession(session, minutes),
    saveSession: async () => tasksFor(owner).saveSession(),
    savePlan: logged('pomodoro', async (plan) => tasksFor(owner).savePomodoroPlan(plan)),
    saveTaskPlan: logged('pomodoro', async (task, plan, basedOn) =>
      tasksFor(owner).setPomodoroPlan(task, plan, basedOn),
    ),
    resetCycle: async () => tasksFor(owner).resetCycle(),
  },
  profile: {
    watch: (listener) =>
      watchSpace(
        owner,
        (space, onError) => space.watchProfile(listener, onError),
        () => listener(null),
      ),
    setName: logged('profile', async (name, basedOn) =>
      tasksFor(owner).setProfileName(name, basedOn),
    ),
  },
  place: {
    readViewState: logged('last place', async () => tasksFor(owner).readViewState()),
    saveViewState: logged('last place', async (change) => tasksFor(owner).saveViewState(change)),
  },
})
