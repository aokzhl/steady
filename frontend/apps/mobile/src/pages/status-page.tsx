import { Link } from 'expo-router'
import { ServiceHealth } from '@/modules/service-health'
import { Screen } from '@/shared/ui/screen'
import { spacing, useColors } from '@/shared/ui/theme'

export function StatusPage() {
  const colors = useColors()
  return (
    <Screen title="Сервисы Steady">
      <ServiceHealth />
      <Link href="/today" style={{ color: colors.primary, paddingVertical: spacing['space-3'] }}>
        Сегодня
      </Link>
      <Link href="/catalog" style={{ color: colors.primary, paddingVertical: spacing['space-3'] }}>
        Каталог компонентов
      </Link>
    </Screen>
  )
}
