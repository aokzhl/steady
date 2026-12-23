import type { ProjectColor } from '@steady/task-sync'
import { projectColorToken } from '@steady/task-sync/project'
import { View } from 'react-native'
import { useColors } from '@/shared/ui/theme'

/**
 * The dot of a project in its colour, a ring without one; `inbox` is the muted one of «Входящие».
 * The name of the project always stands beside it, so screen readers pass it by.
 */
export function ProjectDot({
  color,
  size = 8,
  inbox = false,
}: {
  color: ProjectColor | null
  size?: number
  inbox?: boolean
}) {
  const colors = useColors()
  const token = projectColorToken(color)
  const muted = colors['muted-foreground']
  return (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        marginHorizontal: 1,
        borderRadius: size / 2,
        backgroundColor: token ? colors[token] : inbox ? muted : 'transparent',
        borderWidth: token ? 0 : 1.5,
        borderColor: muted,
      }}
    />
  )
}
