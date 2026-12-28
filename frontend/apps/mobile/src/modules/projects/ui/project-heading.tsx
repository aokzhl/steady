import type { Project } from '@steady/stores'
import { projectDeliveryNote } from '@steady/task-sync/project'
import Archive from 'lucide-react-native/icons/archive'
import RotateCcw from 'lucide-react-native/icons/rotate-ccw'
import { observer } from 'mobx-react-lite'
import { useRef, type ReactNode } from 'react'
import { Text, View, type HostInstance } from 'react-native'
import { Action } from '@/shared/ui/action'
import { useProjects } from '@/modules/space'
import { beginName, useNamedAt } from '@/shared/lib/typed-name'
import { Alert } from '@/shared/ui/alert'
import { MenuButton, useMenuAnchor } from '@/shared/ui/menu'
import { NameField } from '@/shared/ui/name-field'
import { ScreenHeading } from '@/shared/ui/screen'
import { spacing, typography, useColors } from '@/shared/ui/theme'
import { ProjectDot } from './project-dot'
import { ProjectMenu, projectMenuLabel } from './project-menu'

/**
 * The heading of the list of `project`: its dot, its name, which is renamed in place, and «⋯». The
 * project is null until it is known, or for good when the file is `unreadable`.
 */
export const ProjectHeading = observer(function ProjectHeading({
  project,
  narrowed,
  summary,
  unreadable,
}: {
  project: Project | null
  /** What narrows the list. */
  narrowed: readonly string[]
  /** The time the project took, under its name. */
  summary?: ReactNode
  unreadable: boolean
}) {
  const trigger = useRef<HostInstance>(null)
  const menu = useMenuAnchor(trigger)
  const projects = useProjects()
  const { names, problem } = projects
  const editing = useNamedAt(names, 'heading') === project?.id && project !== null
  // The name is read a moment after the list is known.
  if (project === null) return projects.all || unreadable ? <ScreenHeading title="Проект" /> : null
  const refusal = projectDeliveryNote(project.delivery)
  return (
    <>
      <ScreenHeading
        mark={<ProjectDot color={project.color} />}
        caption={project.archived ? 'Проект · в архиве' : 'Проект'}
        title={project.name}
        narrowed={narrowed}
        details={summary}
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
            <MenuButton
              ref={trigger}
              label={projectMenuLabel(project)}
              testID="project-menu"
              onPress={menu.show}
            />
          )
        }
      >
        {refusal !== null && <Alert>{refusal}</Alert>}
        {problem?.id === project.id && <Alert>{problem.text}</Alert>}
      </ScreenHeading>
      {menu.open && (
        <ProjectMenu
          project={project}
          anchor={menu.anchor}
          onRename={() => void beginName(names, project, 'heading')}
          onClose={menu.close}
        />
      )}
    </>
  )
})

/** Over the tasks of an archived project: that they can only be read, and the way back. */
export const ArchiveBanner = observer(function ArchiveBanner({
  project,
  restoring,
  onRestore,
}: {
  project: Project | null
  /** A project is being restored. */
  restoring: boolean
  onRestore: (project: string) => void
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
        disabled={restoring}
        onPress={() => onRestore(project.id)}
      />
    </View>
  )
})
