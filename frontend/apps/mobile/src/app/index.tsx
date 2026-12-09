import { Link } from 'expo-router'
import { ServiceHealth } from '../service-health'
import { spacing } from '../ui/theme'

export default function StatusPage() {
  return (
    <ServiceHealth>
      <Link href="/catalog" style={{ paddingVertical: spacing['space-3'] }}>
        Каталог компонентов
      </Link>
    </ServiceHealth>
  )
}
