import type { ProjectListItem } from '@steady/task-sync'
import { projectDeliveryNote } from '@steady/task-sync/project'
import Archive from 'lucide-react-native/icons/archive'
import Ellipsis from 'lucide-react-native/icons/ellipsis'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import { useEffect, useRef } from 'react'
import { BackHandler, Pressable, Text, View, type HostInstance } from 'react-native'
import { Action } from '@/shared/ui/action'
import { useNamedAt } from '@/shared/lib/typed-name'
import { Alert } from '@/shared/ui/alert'
import { useMenuAnchor } from '@/shared/ui/menu'
import { NameField } from '@/shared/ui/name-field'
import { ScreenHeading } from '@/shared/ui/screen'
import {
  controlHeight,
  dimensions,
  spacing,
  touchSlop,
  typography,
  useColors,
} from '@/shared/ui/theme'
import type { Projects } from '../model/projects'
import { ProjectDot } from './project-dot'
import { ProjectMenu, projectMenuLabel } from './project-menu'

/** «⋯» at the end of the heading. */
function MenuButton({
  label,
  onPress,
  ref,
}: {
  label: string
  onPress: () => void
  ref: React.Ref<HostInstance>
}) {
  const colors = useColors()
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID="project-menu"
      onPress={onPress}
      hitSlop={touchSlop}
      style={({ pressed }) => ({
        width: controlHeight,
        height: controlHeight,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 13,
        backgroundColor: pressed ? colors.accent : colors.card,
      })}
    >
      <Ellipsis size={dimensions['icon-small']} color={colors.foreground} />
    </Pressable>
  )
}

/**
 * The heading of the list of `project`: its dot, its name, which is renamed in place, and «⋯». The
 * project is null until it is known, or for good when the file is `unreadable`.
 */
export function ProjectHeading({
  project,
  projects,
  unreadable,
}: {
  project: ProjectListItem | null
  projects: Projects
  unreadable: boolean
}) {
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  const { names, problem } = projects
  const editing = useNamedAt(names, 'heading') === project?.id && project !== null
  useEffect(() => {
    if (!editing) return
    // The system back gives up the name instead of leaving the app.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      names.cancel()
      return true
    })
    return () => back.remove()
  }, [editing, names])
  // The name is read a moment after the list is known.
  if (project === null) return projects.all || unreadable ? <ScreenHeading title="Проект" /> : null
  const refusal = projectDeliveryNote(project.delivery)
  return (
    <>
      <ScreenHeading
        mark={<ProjectDot color={project.color} />}
        caption={project.archived ? 'Проект · в архиве' : 'Проект'}
        title={project.name}
        field={
          editing ? (
            <NameField
              names={names}
              id={project.id}
              place="heading"
              label="Название проекта"
              height={44}
              fontSize={26}
            />
          ) : undefined
        }
        action={
          !project.archived &&
          !editing && (
            <MenuButton ref={trigger} label={projectMenuLabel(project)} onPress={menu.show} />
          )
        }
      >
        {refusal !== null && <Alert>{refusal}</Alert>}
        {problem?.project === project.id && <Alert>{problem.text}</Alert>}
      </ScreenHeading>
      {menu.open && (
        <ProjectMenu
          project={project}
          anchor={menu.anchor}
          projects={projects}
          onRename={() => void names.begin(project, 'heading')}
          onClose={menu.close}
        />
      )}
    </>
  )
}

/** Over the tasks of an archived project: that they can only be read, and the way back. */
export function ArchiveBanner({
  project,
  projects,
}: {
  project: ProjectListItem | null
  projects: Projects
}) {
  const colors = useColors()
  if (!project?.archived) return null
  return (
    <View
      style={{
        gap: spacing['space-2'],
        paddingVertical: spacing['space-2'],
        paddingHorizontal: spacing['space-3'],
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 9,
        backgroundColor: colors.secondary + '70',
      }}
    >
      <View style={{ flexDirection: 'row', gap: spacing['space-2'] }}>
        <Archive size={15} color={colors['muted-foreground']} />
        <Text
          style={{
            flex: 1,
            color: colors['muted-foreground'],
            fontSize: typography.label.size - 1,
            lineHeight: typography.label.lineHeight,
          }}
        >
          Проект в архиве. Задачи доступны только для просмотра и не попадают в общие списки и
          календарь.
        </Text>
      </View>
      <Action
        label="Восстановить"
        icon={RotateCcw}
        variant="secondary"
        testID="restore-open-project"
        disabled={projects.restoring}
        onPress={() => void projects.restore(project.id)}
      />
    </View>
  )
}
