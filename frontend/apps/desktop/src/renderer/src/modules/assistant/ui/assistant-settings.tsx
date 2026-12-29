import { useEffect, useId, useState, type ReactNode } from 'react'
import { observer } from 'mobx-react-lite'
import { Command } from '@steady/stores'
import type { Assistant } from '@steady/stores/assistant'
import { counted } from '@steady/task-sync/counted'
import { useSidePanel } from '@/modules/side-panel'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { useAssistant } from '../model/assistant-context'
import { failureReason } from '../model/failure-reason'
import { AskDialog } from './ask-dialog'

const vanishing = counted('чат исчезнет', 'чата исчезнут', 'чатов исчезнут')
const staying = counted('чат останется', 'чата останутся', 'чатов останутся')

type AssistantSettingsProps = {
  isGuest: boolean
  /** Closes the settings and goes on with `next`. */
  onLeave: (next: () => void) => void
}

/** «Ассистент» of the settings: whether it is on, and its switch; nothing in a build without it. */
export const AssistantSettings = observer(function AssistantSettings({
  isGuest,
  onLeave,
}: AssistantSettingsProps) {
  const { isAvailable, assistant } = useAssistant()
  const panel = useSidePanel()
  const id = useId()
  if (!isAvailable) return null
  function turnOn() {
    assistant?.askConsent()
    panel?.showAssistant()
  }
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>Ассистент</h3>
      {isGuest ? (
        <Note>Доступно после входа в аккаунт</Note>
      ) : assistant ? (
        <Switch assistant={assistant} onTurnOn={() => onLeave(turnOn)} />
      ) : (
        <Note>Состояние будет видно, когда откроется аккаунт</Note>
      )}
    </section>
  )
})

const Note = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground">{children}</p>
)

type SwitchProps = { assistant: Assistant; onTurnOn: () => void }

const Switch = observer(function Switch({ assistant, onTurnOn }: SwitchProps) {
  const { access, consent, problem } = assistant
  const [isAsking, setAsking] = useState(false)
  useEffect(() => {
    // Another device or the team may have changed it.
    void assistant.refresh()
    void assistant.readList()
  }, [assistant])
  if (access === null)
    return <Note>{problem ? failureReason('Не удалось узнать.', problem) : 'Узнаю…'}</Note>
  if (access === 'closed') return <Note>Пока доступен только участникам беты</Note>
  const isOn = access === 'on'
  return (
    <>
      <div className="settings-line">
        <span>{isOn ? 'Включён' : 'Отключён'}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => (isOn ? setAsking(true) : onTurnOn())}
        >
          {isOn ? 'Отключить…' : 'Включить…'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {!isOn
          ? 'Ваши данные никуда не отправляются'
          : (consent?.summary ?? 'Кому отправляются данные, будет видно, когда появится связь')}
      </p>
      {isAsking && <TurnOffDialog assistant={assistant} onClose={() => setAsking(false)} />}
    </>
  )
})

type TurnOffDialogProps = { assistant: Assistant; onClose: () => void }

const TurnOffDialog = observer(function TurnOffDialog({ assistant, onClose }: TurnOffDialogProps) {
  const [deletes, setDeletes] = useState(false)
  const [turningOff] = useState(() => new Command(assistant.turnOff, { onDone: onClose }))
  const id = useId()
  /** Null while it is not known. */
  const count = assistant.pastChats?.length ?? null
  return (
    <AskDialog
      title="Отключить Ассистента?"
      text="Данные сразу перестанут отправляться, поисковый индекс удалится. Задачи и заметки останутся."
      verb={deletes ? 'Отключить и удалить' : 'Отключить'}
      cancel="Отмена"
      isDangerous={deletes}
      command={turningOff}
      notDone="Не удалось отключить."
      onConfirm={() => void turningOff.run(deletes)}
      onClose={onClose}
    >
      {count !== 0 && (
        <div className="assistant-wipe">
          <Checkbox
            id={id}
            checked={deletes}
            onCheckedChange={(checked) => setDeletes(checked === true)}
          />
          <label htmlFor={id}>
            Удалить историю чатов
            {count !== null && (
              <small>
                {deletes
                  ? `${vanishing(count)}, вернуть их нельзя`
                  : `${staying(count)} в аккаунте`}
              </small>
            )}
          </label>
        </div>
      )}
    </AskDialog>
  )
})
