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
/** Where the panel is: read once by a new page, then told. */
export const panelReadPlaceChannel = 'sessionSurface:readPlace'
export const panelPlaceChannel = 'sessionSurface:place'
export const panelPointChannel = 'sessionSurface:point'
export const panelPressChannel = 'sessionSurface:press'
export const panelCloseChannel = 'sessionSurface:close'
export const panelOpenSteadyChannel = 'sessionSurface:openSteady'

/** The session of the open space as main has it. */
export type SurfaceSession = {
  /** Null without one. */
  session: ActiveSession | null
  /** How long ago the session was told, in ms: its time has gone on since. */
  passed: number
}

/** Where the one panel is, and whether it is open: under the icon of the menu bar, or at the notch. */
export type PanelPlace =
  | { at: 'icon'; open: boolean }
  /** Closed, it is as high as the notch, with the ears of a session beside it. */
  | { at: 'notch'; open: boolean; notch: { width: number; height: number } }
/** How high the panel is for a place it was told, in CSS pixels. */
export type PanelSize = Pick<PanelPlace, 'at' | 'open'> & { height: number }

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
  /** Calls `listener` with where the panel is, now and as it opens, closes or moves. */
  watchPlace(listener: (place: PanelPlace) => void): () => void
  /** Tells how high the panel is: its window follows. */
  resize(size: PanelSize): Promise<void>
  /** The pointer came to the panel at the notch, or left it. */
  point(inside: boolean): Promise<void>
  /**
   * The panel at the notch was pressed: it opens and takes the keys. With `byKeys` a key was, and it stays open
   * without the pointer.
   */
  press(byKeys: boolean): Promise<void>
  close(): Promise<void>
  /** Shows the window of Steady and makes the app active, which nothing else of the panel does. */
  openSteady(): Promise<void>
}
