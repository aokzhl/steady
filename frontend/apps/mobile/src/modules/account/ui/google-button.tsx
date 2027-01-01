import { observer } from 'mobx-react-lite'
import { Image, Platform, Text, View } from 'react-native'
import { Press } from '@/shared/ui/press'
import {
  dimensions,
  largestValue,
  spacing,
  touchTarget,
  useColors,
  useColorTheme,
} from '@/shared/ui/theme'
import type { AccountPage } from '../model/account-page'
import { ErrorNote } from './account-fields'

// Google sets the colours, the letters and the room, not the tokens of Steady:
// https://developers.google.com/identity/branding-guidelines. Where the files come from is told beside them.
const looks = {
  light: {
    surface: '#FFFFFF',
    border: '#747775',
    text: '#1F1F1F',
    mark: require('../../../../assets/google/g-light.png'),
  },
  dark: {
    surface: '#131314',
    border: '#8E918F',
    text: '#E3E3E3',
    mark: require('../../../../assets/google/g-dark.png'),
  },
} as const
const room = Platform.OS === 'android' ? { mark: 10, edge: 12 } : { mark: 12, edge: 16 }
const markSize = 20

/** The ways in without a password, over the form: Apple takes the next row. */
export const GoogleButton = observer(function GoogleButton({ page }: { page: AccountPage }) {
  const { google, isBusy } = page
  const look = looks[useColorTheme()]
  return (
    <>
      <View style={{ gap: spacing['space-2'] }}>
        <Press
          accessibilityRole="button"
          accessibilityLabel="Продолжить с Google"
          accessibilityState={{ disabled: isBusy }}
          testID="continue-with-google"
          disabled={isBusy}
          onPress={() => void page.startGoogle()}
          style={({ pressed }) => ({
            minHeight: touchTarget,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: room.mark,
            paddingVertical: spacing['space-2'],
            paddingHorizontal: room.edge,
            borderWidth: 1,
            borderColor: look.border,
            borderRadius: dimensions['surface-radius'] - 2,
            backgroundColor: look.surface,
            opacity: isBusy ? 0.5 : pressed ? 0.75 : 1,
          })}
        >
          <Image source={look.mark} style={{ width: markSize, height: markSize }} />
          <Text
            maxFontSizeMultiplier={largestValue}
            style={{
              flexShrink: 1,
              color: look.text,
              fontFamily: 'GoogleSans-Medium',
              fontSize: 14,
              lineHeight: 20,
            }}
          >
            Продолжить с Google
          </Text>
        </Press>
        <ErrorNote message={google.problem ?? ''} />
      </View>
      <Divider>или по email</Divider>
    </>
  )
})

const Divider = ({ children }: { children: string }) => {
  const colors = useColors()
  const line = <View style={{ flex: 1, height: 1, backgroundColor: colors.border }} />
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      {line}
      <Text style={{ flexShrink: 1, color: colors['muted-foreground'], fontSize: 12 }}>
        {children}
      </Text>
      {line}
    </View>
  )
}
