import type { ActiveSession, SessionAction, SessionTool } from '@steady/task-sync'

export type { ActiveSession, SessionAction, SessionTool } from '@steady/task-sync'

// What the panel of the session outside the window (#179) asks main for: the session of the open space and its
// commands. The tasks and the account are not in it, and main refuses their channels to the panel.
export const panelReadChannel = 'sessionSurface:read'
export const panelSessionChannel = 'sessionSurface:session'
export const panelStartChannel = 'sessionSurface:start'
export const panelChangeChannel = 'sessionSurface:change'
export const panelAdjustChannel = 'sessionSurface:adjust'
export const panelSaveChannel = 'sessionSurface:save'
export const panelSizeChannel = 'sessionSurface:size'
export const panelCloseChannel = 'sessionSurface:close'
export const panelOpenSteadyChannel = 'sessionSurface:openSteady'

/** The session of the open space as main has it. */
export type SurfaceSession = {
  /** Null without one. */
  session: ActiveSession | null
  /** How long ago the session was told, in ms: its time has gone on since. */
  passed: number
}

export type PanelApi = {
  /**
   * Calls `listener` with the session, now and after each change of it, not as its time goes on; null while no
   * space is open.
   */
  watchSession(listener: (read: SurfaceSession | null) => void): () => void
  /** Starts a tool without a task, a pomodoro by the general settings. */
  start(tool: SessionTool): Promise<void>
  change(session: string, action: SessionAction): Promise<void>
  adjust(session: string, minutes: number): Promise<void>
  save(): Promise<void>
  /** Tells how high the panel is, in CSS pixels: its window follows. */
  resize(height: number): Promise<void>
  close(): Promise<void>
  /** Shows the window of Steady and makes the app active, which nothing else of the panel does. */
  openSteady(): Promise<void>
}
