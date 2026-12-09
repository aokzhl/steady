import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'

import { useSessionLifecycle } from '@/modules/account'

const queryClient = new QueryClient()

export function AppLayout() {
  useSessionLifecycle()
  return (
    <QueryClientProvider client={queryClient}>
      <Stack>
        <Stack.Screen name="index" options={{ title: 'Steady' }} />
        <Stack.Screen name="catalog" options={{ title: 'Компоненты' }} />
        <Stack.Screen name="today" options={{ title: 'Задачи' }} />
        <Stack.Screen name="account" options={{ title: 'Steady' }} />
      </Stack>
    </QueryClientProvider>
  )
}

export default AppLayout
