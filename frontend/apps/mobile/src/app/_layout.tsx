import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { reaction } from 'mobx'
import { useEffect } from 'react'
import { StatusBar } from 'react-native'

import { accountStore, useSessionLifecycle } from '@/modules/account'
import { followAccountTasks } from '@/modules/tasks'
import { useColors, useColorTheme } from '@/shared/ui/theme'

const queryClient = new QueryClient()

export function AppLayout() {
  useSessionLifecycle()
  const colors = useColors()
  const theme = useColorTheme()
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
      {/* Screens draw their own top bars under a status bar that follows the system theme. */}
      <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="account" />
      </Stack>
    </QueryClientProvider>
  )
}

export default AppLayout
