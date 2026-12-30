import type { ProjectColor } from '@steady/task-sync'
import { projectColorName, projectColors } from '@steady/task-sync/project'
import { Select } from '@/shared/ui/select'
import { ProjectDot } from './project-dot'

type ColorPickProps = {
  value: ProjectColor | null
  onChange: (color: ProjectColor | null) => void
}

/** The colour of a project in a line of a card. */
export const ColorPick = (props: ColorPickProps) => (
  <Select
    {...props}
    look="pick"
    menuWidth={224}
    label="Цвет"
    hint="Открывает выбор цвета"
    valueText={projectColorName(props.value)}
    icon={<ProjectDot color={props.value} />}
    choices={projectColors.map((color) => ({
      ...{ value: color, label: projectColorName(color) },
      icon: <ProjectDot color={color} />,
    }))}
    testID="color-pick"
  />
)
