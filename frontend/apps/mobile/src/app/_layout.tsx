import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { useEffect } from 'react'
import { StatusBar } from 'react-native'

import { useSessionLifecycle } from '@/modules/account'
import { followWorkspaceTasks } from '@/modules/tasks'
import { useColors, useColorTheme } from '@/shared/ui/theme'

const queryClient = new QueryClient()

export function AppLayout() {
  useSessionLifecycle()
  const colors = useColors()
  const theme = useColorTheme()
  // The tasks of the guest or the signed-in account stay open, and an account keeps syncing, on
  // every screen; signing in or out switches them.
  useEffect(() => followWorkspaceTasks(), [])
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
