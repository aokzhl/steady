import { observer } from 'mobx-react-lite'
import { PomodoroLauncher } from '@/modules/focus'
import type { OpenSpace } from '../model/open-space'
import { StopSessionDialog } from './stop-session-dialog'

/** What the commands ask, above the rows: the task may leave its list, and what was typed stays. */
export const SpaceDialogs = observer(function SpaceDialogs({ space }: { space: OpenSpace }) {
  const { stopping, tools, opening } = space
  const { configuring } = tools
  return (
    <>
      {stopping.question && <StopSessionDialog {...stopping.question} onAnswer={stopping.answer} />}
      {configuring && (
        <PomodoroLauncher
          focus={tools.focus}
          scope={opening.scope}
          opening={opening.count}
          occurrence={configuring.occurrence}
          title={configuring.title}
          onStart={tools.launch}
          onClose={() => tools.configure(null)}
          returnFocus={() => {
            if (configuring.from?.isConnected) return configuring.from
            space.focusList()
            return null
          }}
        />
      )}
    </>
  )
})
