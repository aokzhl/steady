import Plus from 'lucide-react-native/icons/plus'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Sheet } from '@/shared/ui/sheet'
import { TextField } from '@/shared/ui/text-field'
import { floatingRadius, floatingSize, spacing, typography, useColors } from '@/shared/ui/theme'
import { useCreateTask } from '../model/day-tasks'

/**
 * The minimal create sheet of the MVP: a title and «Готово», which adds the task to the day of
 * the list, without a project. The full «Новая задача» form comes later (#152). A failed write
 * keeps the title for another «Готово».
 */
function CreateSheet({ owner, day, onClose }: { owner: string; day: string; onClose: () => void }) {
  const colors = useColors()
  const [title, setTitle] = useState('')
  const create = useCreateTask(owner, day)
  const ready = title.trim() !== '' && !create.isPending
  function save() {
    // A second «Готово» while the task is being written must not add it twice.
    if (ready) create.mutate(title, { onSuccess: onClose })
  }
  return (
    <Sheet title="Новая задача" onClose={onClose} onBack={onClose} fit>
      <TextField
        label="Название"
        placeholder="Что нужно сделать?"
        value={title}
        onChangeText={setTitle}
        autoFocus
        maxLength={500}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={save}
        testID="new-task-title"
      />
      {create.isError && (
        <Text accessibilityRole="alert" style={{ color: colors.destructive }}>
          Не удалось создать задачу. Повторите попытку.
        </Text>
      )}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing['space-3'],
        }}
      >
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            paddingHorizontal: 2,
            color: colors['muted-foreground'],
            fontSize: typography.label.size,
          }}
        >
          Входящие · Сегодня
        </Text>
        <Action label="Готово" testID="create-task" disabled={!ready} onPress={save} />
      </View>
    </Sheet>
  )
}

/** «＋» in the bottom right corner of a list, which opens the create sheet. */
export function NewTask({ owner, day }: { owner: string; day: string }) {
  const colors = useColors()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Новая задача"
        testID="new-task"
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          width: floatingSize,
          height: floatingSize,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: floatingRadius,
          backgroundColor: colors.primary,
          opacity: pressed ? 0.85 : 1,
          boxShadow: `0 4px 20px ${colors['shadow-color']}AB`,
        })}
      >
        <Plus size={25} color={colors['primary-foreground']} />
      </Pressable>
      {open && <CreateSheet owner={owner} day={day} onClose={() => setOpen(false)} />}
    </>
  )
}
