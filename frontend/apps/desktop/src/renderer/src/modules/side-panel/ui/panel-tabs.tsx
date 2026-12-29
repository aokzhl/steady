import { observer } from 'mobx-react-lite'
import type { SidePanel } from '../model/side-panel'

/** «Детали / Ассистент» at the top of the panel, while the Assistant is open. */
export const PanelTabs = observer(function PanelTabs({ panel }: { panel: SidePanel }) {
  const { isAssistantShown, hasDetails } = panel
  return (
    <div role="group" aria-label="Что в панели" className="panel-tabs">
      <button
        type="button"
        aria-pressed={!isAssistantShown}
        disabled={!hasDetails}
        title={hasDetails ? undefined : 'Выберите задачу'}
        onClick={panel.chooseDetails}
      >
        Детали
      </button>
      <button type="button" aria-pressed={isAssistantShown} onClick={panel.showAssistant}>
        Ассистент
      </button>
    </div>
  )
})
