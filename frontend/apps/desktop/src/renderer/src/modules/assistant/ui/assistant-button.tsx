import { Sparkles } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { useSidePanel, type SidePanel } from '@/modules/side-panel'
import { useCommandKey } from '@/shared/lib/shortcut'
import { Button } from '@/shared/ui/button'
import { useAssistant } from '../model/assistant-context'

/** «Ассистент» of the title bar with ⌘J, which open and close it; nothing for whoever may not use it. */
export const AssistantButton = observer(function AssistantButton() {
  const panel = useSidePanel()
  const { assistant } = useAssistant()
  return panel && assistant?.isThere && <PanelButton panel={panel} />
})

const PanelButton = observer(function PanelButton({ panel }: { panel: SidePanel }) {
  useCommandKey('j', panel.toggleAssistant)
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="title-command assistant-button"
      aria-label="Ассистент"
      aria-keyshortcuts="Meta+J"
      aria-pressed={panel.isAssistantShown}
      onClick={panel.toggleAssistant}
    >
      <Sparkles /> <span>Ассистент</span>
      <kbd aria-hidden>⌘ J</kbd>
    </Button>
  )
})
