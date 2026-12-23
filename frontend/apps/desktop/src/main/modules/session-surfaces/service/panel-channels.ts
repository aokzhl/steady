import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import { isAdjustment, sessionActionLabels } from '@steady/task-sync/time-session'
import { z } from 'zod'

import {
  panelAdjustChannel,
  panelChangeChannel,
  panelCloseChannel,
  panelOpenSteadyChannel,
  panelPointChannel,
  panelPressChannel,
  panelReadChannel,
  panelReadPlaceChannel,
  panelSaveChannel,
  panelSizeChannel,
  panelStartChannel,
  type PanelSize,
  type SessionAction,
  type SessionTool,
} from '../../../../panel-ipc'
import type { OpenSession, Surfaces } from './surfaces'

type PanelPorts = {
  session: Omit<OpenSession, 'follow'>
  surfaces: Pick<Surfaces, 'read' | 'place' | 'dismiss' | 'resize' | 'point' | 'press'>
  openSteady: () => void
  /** Refuses whoever is not the panel. */
  assertPanel: (event: IpcMainInvokeEvent) => void
}

const tool = z.enum(['pomodoro', 'stopwatch'] satisfies SessionTool[])
const change = z.tuple([z.uuid(), z.enum(Object.keys(sessionActionLabels) as SessionAction[])])
const adjustment = z.tuple([z.uuid(), z.number().refine(isAdjustment)])
const size = z.strictObject({
  at: z.enum(['icon', 'notch']),
  open: z.boolean(),
  height: z.number().min(1).max(1000),
} satisfies Record<keyof PanelSize, z.ZodType>)

/** Answers the panel of the session: its commands go to the session of the space that is open. */
export function handlePanelChannels(
  ipc: Pick<IpcMain, 'handle'>,
  { session, surfaces, openSteady, assertPanel }: PanelPorts,
) {
  const handle = (channel: string, run: (...args: unknown[]) => unknown) =>
    ipc.handle(channel, (event, ...args: unknown[]) => {
      assertPanel(event)
      return run(...args)
    })
  handle(panelReadChannel, surfaces.read)
  handle(panelStartChannel, (chosen) => session.start(tool.parse(chosen)))
  handle(panelChangeChannel, (id, action) => session.change(...change.parse([id, action])))
  handle(panelAdjustChannel, (id, minutes) => session.adjust(...adjustment.parse([id, minutes])))
  handle(panelSaveChannel, () => session.save())
  handle(panelReadPlaceChannel, surfaces.place)
  handle(panelSizeChannel, (next) => surfaces.resize(size.parse(next)))
  handle(panelPointChannel, (inside) => surfaces.point(z.boolean().parse(inside)))
  handle(panelPressChannel, (byKeys) => surfaces.press(z.boolean().parse(byKeys)))
  handle(panelCloseChannel, surfaces.dismiss)
  handle(panelOpenSteadyChannel, () => {
    surfaces.dismiss()
    openSteady()
  })
}
