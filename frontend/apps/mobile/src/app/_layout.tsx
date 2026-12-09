import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'

import { DemoTaskProvider } from '../modules/tasks'

const queryClient = new QueryClient()

export default function AppLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <DemoTaskProvider>
        <Stack>
          <Stack.Screen name="index" options={{ title: 'Steady' }} />
          <Stack.Screen name="catalog" options={{ title: 'Компоненты' }} />
          <Stack.Screen name="today" options={{ title: 'Задачи' }} />
        </Stack>
      </DemoTaskProvider>
    </QueryClientProvider>
  )
}
