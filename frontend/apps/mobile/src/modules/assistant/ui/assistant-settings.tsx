import { failureReason, type Assistant } from '@steady/stores/assistant'
import { counted } from '@steady/task-sync/counted'
import { observer } from 'mobx-react-lite'
import { useEffect, useState, type PropsWithChildren } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useCommand } from '@/shared/lib/use-command'
import { Action } from '@/shared/ui/action'
import { CheckboxSquare, useAsked } from '@/shared/ui/checkbox'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import { AskDialog } from './ask-dialog'
import { useAssistant } from './assistant-provider'
import { told } from './chat-text'

const vanishing = counted('чат исчезнет', 'чата исчезнут', 'чатов исчезнут')
const staying = counted('чат останется', 'чата останутся', 'чатов останутся')

/** What the card «Ассистент» of the settings holds: whether it is on, and its switch. */
export const AssistantSettings = observer(function AssistantSettings({
  isGuest,
}: {
  isGuest: boolean
}) {
  const { assistant } = useAssistant()
  return (
    <View
      testID="settings-assistant"
      style={{ gap: 6, paddingVertical: 14, paddingHorizontal: 16 }}
    >
      {isGuest ? (
        <Note>Доступно после входа в аккаунт</Note>
      ) : assistant ? (
        <Switch assistant={assistant} />
      ) : (
        <Note>Состояние будет видно, когда откроется аккаунт</Note>
      )}
    </View>
  )
})

const Note = ({ children }: PropsWithChildren) => (
  <Text style={{ ...told, color: useColors()['muted-foreground'] }}>{children}</Text>
)

const Switch = observer(function Switch({ assistant }: { assistant: Assistant }) {
  const colors = useColors()
  const { isShown, show } = useAssistant()
  const { access, consent, problem } = assistant
  const [isAsking, setAsking] = useState(false)
  useEffect(() => {
    // Another device or the team may have changed it, and the chat over the settings the number of the chats.
    if (isShown) return
    void assistant.refresh()
    void assistant.readList()
  }, [assistant, isShown])
  if (access === null)
    return <Note>{problem ? failureReason('Не удалось узнать.', problem) : 'Узнаю…'}</Note>
  if (access === 'closed') return <Note>Пока доступен только участникам беты</Note>
  const isOn = access === 'on'
  function turnOn() {
    assistant.askConsent()
    show()
  }
  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing['space-2'],
        }}
      >
        <Text style={{ color: colors.foreground, fontSize: 15 }}>
          {isOn ? 'Включён' : 'Отключён'}
        </Text>
        <Action
          label={isOn ? 'Отключить…' : 'Включить…'}
          variant="secondary"
          centered
          testID={isOn ? 'turn-assistant-off' : 'turn-assistant-on'}
          onPress={() => (isOn ? setAsking(true) : turnOn())}
        />
      </View>
      <Note>
        {!isOn
          ? 'Ваши данные никуда не отправляются'
          : (consent?.summary ?? 'Кому отправляются данные, будет видно, когда появится связь')}
      </Note>
      {isAsking && <TurnOffDialog assistant={assistant} onClose={() => setAsking(false)} />}
    </>
  )
})

type TurnOffDialogProps = { assistant: Assistant; onClose: () => void }

const TurnOffDialog = observer(function TurnOffDialog({ assistant, onClose }: TurnOffDialogProps) {
  const [deletes, setDeletes] = useState(false)
  const turningOff = useCommand(assistant.turnOff, { onDone: onClose })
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
      {count !== 0 && <DeletesChats {...{ count, deletes }} onChange={setDeletes} />}
    </AskDialog>
  )
})

type DeletesChatsProps = {
  count: number | null
  deletes: boolean
  onChange: (deletes: boolean) => void
}

/** «Удалить историю чатов»: pressed anywhere on it, as its words tell what happens. */
const DeletesChats = ({ count, deletes, onChange }: DeletesChatsProps) => {
  const colors = useColors()
  const [asked, ask] = useAsked()
  const label = 'Удалить историю чатов'
  const outcome =
    count === null
      ? null
      : deletes
        ? `${vanishing(count)}, вернуть их нельзя`
        : `${staying(count)} в аккаунте`
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={[label, outcome].filter(Boolean).join(', ')}
      accessibilityState={{ checked: deletes }}
      testID="delete-chats"
      onPress={() => {
        ask(!deletes)
        onChange(!deletes)
      }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: 9,
        paddingVertical: 10,
        paddingHorizontal: 11,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 9,
        backgroundColor: pressed ? colors.accent : 'transparent',
      })}
    >
      <View style={{ marginTop: 1 }}>
        <CheckboxSquare checked={deletes} asked={asked} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{
            color: colors.foreground,
            fontSize: typography.body.size,
            lineHeight: typography.body.lineHeight,
          }}
        >
          {label}
        </Text>
        {outcome && (
          <Text style={{ color: colors['muted-foreground'], fontSize: 12, lineHeight: 18 }}>
            {outcome}
          </Text>
        )}
      </View>
    </Pressable>
  )
}
