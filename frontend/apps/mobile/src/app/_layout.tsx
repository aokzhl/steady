import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { reaction } from 'mobx'
import { useEffect } from 'react'

import { accountStore, useSessionLifecycle } from '@/modules/account'
import { followAccountTasks } from '@/modules/tasks'

const queryClient = new QueryClient()

export function AppLayout() {
  useSessionLifecycle()
  // The signed-in account's tasks keep syncing on every screen; leaving it closes its space.
  useEffect(() => {
    const stop = reaction(() => accountStore.workspaceOwner, followAccountTasks, {
      fireImmediately: true,
    })
    return () => {
      stop()
      followAccountTasks(null)
    }
  }, [])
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
