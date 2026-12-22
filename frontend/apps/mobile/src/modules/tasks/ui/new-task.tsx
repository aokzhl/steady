import Plus from 'lucide-react-native/icons/plus'
import { hasQuickAdd, quickAddContext } from '@steady/task-sync/task-list'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { Sheet } from '@/shared/ui/sheet'
import { TextField } from '@/shared/ui/text-field'
import { floatingRadius, floatingSize, spacing, typography, useColors } from '@/shared/ui/theme'
import { useCreateTask } from '../model/task-list'
import { useRestoredTasks, useTasks, type Space } from './tasks-provider'

/**
 * The minimal create sheet of the MVP: a title and «Готово», which adds the task to the day of
 * the list, without a project; a task the list does not show, as one without a day, opens
 * «Входящие». The full «Новая задача» form comes later (#152). A failed write
 * keeps the title for another «Готово».
 */
function CreateSheet({ space, onClose }: { space: Space; onClose: () => void }) {
  const { list, today } = useTasks()
  const colors = useColors()
  const [title, setTitle] = useState('')
  const create = useCreateTask(space.owner, list, today, space.showAdded)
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
      {create.isError && <Alert>Не удалось создать задачу. Повторите попытку.</Alert>}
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
          {quickAddContext(list, today)}
        </Text>
        <Action label="Готово" testID="create-task" disabled={!ready} onPress={save} />
      </View>
    </Sheet>
  )
}

/**
 * «＋» in the bottom right corner of a list, which opens the create sheet. «Выполненные» and a file
 * that cannot be read have none: a task could not be added there.
 */
export function NewTask() {
  const tasks = useRestoredTasks()
  const colors = useColors()
  const [open, setOpen] = useState(false)
  if (!tasks?.space) return null
  const { list, space } = tasks
  // A sheet already open keeps what the user typed.
  if (!open && (!hasQuickAdd(list) || space.unreadable)) return null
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
      {open && <CreateSheet space={space} onClose={() => setOpen(false)} />}
    </>
  )
}
