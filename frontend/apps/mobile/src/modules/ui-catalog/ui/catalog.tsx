import { useState } from 'react'
import { Text } from 'react-native'
import { Controller, useForm } from 'react-hook-form'
import { Action } from '@/shared/ui/action'
import { FormSheet } from '@/shared/ui/form-sheet'
import { Screen } from '@/shared/ui/screen'
import { TextField } from '@/shared/ui/text-field'
import { TimeField } from '@/shared/ui/time-field'
import { useColors } from '@/shared/ui/theme'

export function Catalog() {
  const colors = useColors()
  const [time, setTime] = useState(() => {
    const today = new Date()
    today.setHours(9, 0, 0, 0)
    return today
  })
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState('')
  const form = useForm({ defaultValues: { name: '' } })
  return (
    <Screen title="Каталог компонентов">
      <Action
        label="Открыть диалог"
        onPress={() => {
          form.reset({ name: saved })
          setOpen(true)
        }}
      />
      {saved ? <Text style={{ color: colors.foreground }}>{saved}</Text> : null}
      <TimeField value={time} onChange={setTime} />
      <FormSheet title="Пример формы" visible={open} onClose={() => setOpen(false)}>
        <Controller
          control={form.control}
          name="name"
          rules={{ validate: (name) => name.trim().length > 0 || 'Введите название' }}
          render={({ field, fieldState }) => (
            <TextField
              label="Название"
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
            />
          )}
        />
        <Action
          label="Сохранить"
          onPress={form.handleSubmit(({ name }) => {
            setSaved(name.trim())
            setOpen(false)
          })}
        />
        <Action label="Отмена" variant="text" onPress={() => setOpen(false)} />
      </FormSheet>
    </Screen>
  )
}
