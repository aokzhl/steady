import type { TaskProject } from '@steady/task-sync'
import { projectLabel } from '@steady/task-sync/project'
import { listTitle } from '@steady/task-sync/task-list'
import ChevronDown from 'lucide-react-native/icons/chevron-down'
import Folder from 'lucide-react-native/icons/folder'
import { useRef } from 'react'
import { Pressable, Text, useWindowDimensions, View, type HostInstance } from 'react-native'
import { Alert } from '@/shared/ui/alert'
import { Menu, MenuChoice } from '@/shared/ui/menu'
import {
  controlHeight,
  dimensions,
  spacing,
  touchSlop,
  typography,
  useColors,
} from '@/shared/ui/theme'
import { ProjectDot } from './project-dot'
import { useMenuAnchor } from './project-menu'

/** The dot of a project; a folder stands for tasks without one. */
function ProjectGlyph({ project }: { project: Pick<TaskProject, 'color'> | null }) {
  const colors = useColors()
  return project ? (
    <ProjectDot color={project.color} />
  ) : (
    <Folder size={dimensions['icon-small']} color={colors['muted-foreground']} />
  )
}

/** «Проект» of the details and the full form: «Входящие» or one of the projects not in the archive. */
export function ProjectPicker({
  value,
  projects,
  problem = null,
  disabled = false,
  onOpen,
  onChange,
}: {
  /** The id of the project; null is «Без проекта», shown as «Входящие». */
  value: string | null
  /** Every project of the space, the archived ones too. */
  projects: readonly TaskProject[]
  /** Why the chosen project takes no tasks. */
  problem?: string | null
  disabled?: boolean
  onOpen: () => void
  onChange: (project: string | null) => void
}) {
  const colors = useColors()
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  // Beside its label the largest text would have room for a few letters.
  const stacked = useWindowDimensions().fontScale > 1.6
  const chosen = projects.find(({ id }) => id === value) ?? null
  const inbox = listTitle('inbox')
  const name = chosen ? projectLabel(chosen) : value === null ? inbox : 'Не найден'
  const choices = [null, ...projects.filter(({ archived }) => !archived)]
  return (
    <View style={{ gap: spacing['space-2'] }}>
      <View
        style={{
          flexDirection: stacked ? 'column' : 'row',
          alignItems: stacked ? 'stretch' : 'center',
          gap: 6,
        }}
      >
        <View
          style={{ flex: stacked ? 0 : 0.8, flexDirection: 'row', alignItems: 'center', gap: 6 }}
        >
          <Folder size={dimensions['icon-small']} color={colors['muted-foreground']} />
          <Text style={{ color: colors['muted-foreground'], fontSize: typography.label.size - 1 }}>
            Проект
          </Text>
        </View>
        <Pressable
          ref={trigger}
          accessibilityRole="button"
          accessibilityLabel={'Проект: ' + name}
          accessibilityHint="Открывает выбор проекта"
          accessibilityState={{ disabled }}
          testID="project-picker"
          disabled={disabled}
          onPress={() => {
            onOpen()
            menu.show()
          }}
          hitSlop={touchSlop}
          style={({ pressed }) => ({
            flex: stacked ? 0 : 1.2,
            minHeight: controlHeight,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing['space-2'],
            paddingHorizontal: spacing['space-3'],
            borderWidth: 1,
            borderColor: problem === null ? colors.input : colors.destructive,
            borderRadius: 8,
            backgroundColor: pressed ? colors.accent : colors.card,
            opacity: disabled ? 0.5 : 1,
          })}
        >
          <ProjectGlyph project={chosen} />
          <Text
            numberOfLines={1}
            style={{ flex: 1, color: colors.foreground, fontSize: typography.body.size + 1 }}
          >
            {name}
          </Text>
          <ChevronDown size={dimensions['icon-small']} color={colors['muted-foreground']} />
        </Pressable>
      </View>
      {problem !== null && <Alert>{problem}</Alert>}
      {menu.open && (
        <Menu
          anchor={menu.anchor}
          label="Проект"
          width={menu.anchor?.width ?? 224}
          onClose={menu.close}
        >
          {choices.map((project) => (
            <MenuChoice
              key={project?.id ?? 'inbox'}
              label={project?.name ?? inbox}
              icon={<ProjectGlyph project={project} />}
              selected={(project?.id ?? null) === value}
              ticked
              onPress={() => {
                menu.close()
                if ((project?.id ?? null) !== value) onChange(project?.id ?? null)
              }}
            />
          ))}
        </Menu>
      )}
    </View>
  )
}
