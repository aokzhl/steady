import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { useEffect } from 'react'
import { LogBox, StatusBar } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'

import { useSessionLifecycle } from '@/modules/account'
import { GuestImportPage, guestImports } from '@/modules/guest-import'
import { themeChoice } from '@/modules/settings'
import { followWorkspaceTasks } from '@/modules/task-space'
import { useColors, useColorTheme } from '@/shared/ui/theme'

const queryClient = new QueryClient()

// Before the first frame, which would show the theme of the system.
themeChoice.restore()

// `mise run mobile:smoke` checks a dev build, where LogBox notices would cover the screen.
if (process.env.EXPO_PUBLIC_STEADY_SMOKE) LogBox.ignoreAllLogs()

export function AppLayout() {
  useSessionLifecycle()
  const colors = useColors()
  const theme = useColorTheme()
  // The tasks of the guest or the signed-in account stay open, and an account keeps syncing, on
  // every screen; signing in or out switches them.
  useEffect(() => followWorkspaceTasks(), [])
  // After the tasks: it works with the space of the account that has just opened.
  useEffect(() => guestImports.follow(), [])
  return (
    <QueryClientProvider client={queryClient}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardProvider>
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
          <GuestImportPage />
        </KeyboardProvider>
      </GestureHandlerRootView>
    </QueryClientProvider>
  )
}

export default AppLayout
