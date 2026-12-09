import { useState } from 'react'
import { Modal, Text, TextInput } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Action } from '../ui/action'
import { Screen } from '../ui/screen'
import { TimeField } from '../ui/time-field'
import { spacing, useColors } from '../ui/theme'

export default function Catalog() {
  const colors = useColors()
  const [time, setTime] = useState(() => {
    const today = new Date()
    today.setHours(9, 0, 0, 0)
    return today
  })
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [saved, setSaved] = useState('')
  const [invalid, setInvalid] = useState(false)
  return (
    <Screen title="Каталог компонентов">
      <Action
        label="Открыть диалог"
        onPress={() => {
          setName(saved)
          setInvalid(false)
          setOpen(true)
        }}
      />
      {saved && <Text style={{ color: colors.foreground }}>{saved}</Text>}
      <TimeField value={time} onChange={setTime} />
      <Modal visible={open} presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
          <Screen title="Пример формы">
            <Text style={{ color: colors.foreground }}>Название</Text>
            <TextInput
              accessibilityLabel="Название"
              value={name}
              onChangeText={(text) => {
                setName(text)
                setInvalid(false)
              }}
              style={{
                color: colors.foreground,
                borderColor: invalid ? colors.destructive : colors['muted-foreground'],
                borderWidth: 1,
                borderRadius: spacing['space-2'],
                padding: spacing['space-3'],
              }}
            />
            {invalid && (
              <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
                Введите название
              </Text>
            )}
            <Action
              label="Сохранить"
              onPress={() => {
                if (!name.trim()) {
                  setInvalid(true)
                  return
                }
                setSaved(name.trim())
                setOpen(false)
              }}
            />
            <Action label="Отмена" variant="text" onPress={() => setOpen(false)} />
          </Screen>
        </SafeAreaView>
      </Modal>
    </Screen>
  )
}
