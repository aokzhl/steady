import { Link } from 'expo-router'
import { ServiceHealth } from '../service-health'
import { spacing, useColors } from '../ui/theme'

export default function StatusPage() {
  const colors = useColors()
  return (
    <ServiceHealth>
      <Link href="/today" style={{ color: colors.primary, paddingVertical: spacing['space-3'] }}>
        Сегодня
      </Link>
      <Link href="/catalog" style={{ color: colors.primary, paddingVertical: spacing['space-3'] }}>
        Каталог компонентов
      </Link>
    </ServiceHealth>
  )
}
