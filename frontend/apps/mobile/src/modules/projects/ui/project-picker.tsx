import type { ProjectListItem, TaskProject } from '@steady/task-sync'
import { projectLabel, takesTasks } from '@steady/task-sync/project'
import { listTitle } from '@steady/task-sync/task-list'
import Folder from 'lucide-react-native/icons/folder'
import { Text, useWindowDimensions, View } from 'react-native'
import { Alert } from '@/shared/ui/alert'
import { Select } from '@/shared/ui/select'
import { dimensions, spacing, typography, useColors } from '@/shared/ui/theme'
import { ProjectDot } from './project-dot'

/** The dot of a project; a folder stands for tasks without one. */
function ProjectGlyph({ project }: { project: Pick<TaskProject, 'color'> | null }) {
  const colors = useColors()
  return project ? (
    <ProjectDot color={project.color} />
  ) : (
    <Folder size={dimensions['icon-small']} color={colors['muted-foreground']} />
  )
}

/** The dot beside the name of a project, or beside «Входящие». */
const NameDot = ({ project }: { project: Pick<TaskProject, 'color'> | null }) => (
  <ProjectDot color={project?.color ?? null} inbox={project === null} />
)

type Choosing = {
  /** The id of the project; null is «Без проекта», shown as «Входящие». */
  value: string | null
  /** Every project of the space, the archived ones too. */
  projects: readonly ProjectListItem[]
  /** Why the chosen project takes no tasks. */
  problem?: string | null
  disabled?: boolean
  onOpen?: () => void
  onChange: (project: string | null) => void
}

/** The field that opens the choice: «Входящие» or one of the projects that take tasks. */
function ProjectSelect({
  value,
  projects,
  problem = null,
  onOpen,
  ...props
}: Choosing & { look?: 'chip' | 'pick'; menuWidth?: number; testID: string }) {
  const chosen = projects.find(({ id }) => id === value) ?? null
  const inbox = listTitle('inbox')
  const choices = [null, ...projects.filter(takesTasks)]
  return (
    <Select
      {...props}
      label="Проект"
      hint="Открывает выбор проекта"
      value={value}
      valueText={chosen ? projectLabel(chosen) : value === null ? inbox : 'Не найден'}
      icon={
        props.look === 'pick' ? <NameDot project={chosen} /> : <ProjectGlyph project={chosen} />
      }
      choices={choices.map((project) => ({
        value: project?.id ?? null,
        label: project?.name ?? inbox,
        icon: <ProjectGlyph project={project} />,
      }))}
      invalid={problem !== null}
      {...(onOpen && { onOpen })}
    />
  )
}

/** The project of a task added with its title only, in the row under it. */
export const ProjectChip = (props: Choosing) => (
  <ProjectSelect {...props} look="chip" menuWidth={224} testID="quick-project" />
)

/** The project of a task in a line of a card. */
export const ProjectPick = (props: Omit<Choosing, 'problem'>) => (
  <ProjectSelect {...props} look="pick" menuWidth={224} testID="project-pick" />
)

/** «Проект» of the details and the full form. */
export function ProjectPicker(props: Choosing) {
  const { problem = null } = props
  const colors = useColors()
  // Beside its label the largest text would have room for a few letters.
  const stacked = useWindowDimensions().fontScale > 1.6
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
        <View style={{ flex: stacked ? 0 : 1.2 }}>
          <ProjectSelect {...props} testID="project-picker" />
        </View>
      </View>
      {problem !== null && <Alert>{problem}</Alert>}
    </View>
  )
}
