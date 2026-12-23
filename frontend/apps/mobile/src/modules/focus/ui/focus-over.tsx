import { FullFocus } from './full-focus'
import { LaunchSheet } from './launch-sheet'

/**
 * What the tools of a task open over a `place`: the settings of its pomodoro, then «Фокус» over the whole
 * screen. The modules have one, and so does each sheet with a `ToolMenu`: iPhone shows a sheet only over the
 * one it belongs to.
 */
export function FocusOver({ place }: { place: string }) {
  return (
    <>
      <LaunchSheet place={place} />
      <FullFocus place={place} />
    </>
  )
}
