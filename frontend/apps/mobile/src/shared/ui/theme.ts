import { Platform, useColorScheme } from 'react-native'
import tokens from '../../../../../../design/steady-focus/shadcn-prototype/src/design-tokens-platforms.json'

export const { dimensions, spacing, typography } = tokens

/** The touch target of the platform: 44 pt on iOS, 48 dp on Android. */
export const touchTarget =
  Platform.OS === 'android'
    ? tokens.platforms.Android.controlTarget
    : tokens.platforms.iPhone.controlTarget

/** The corner radius of a checkbox square, which differs between iOS and Android. */
export const checkboxRadius =
  Platform.OS === 'android' ? dimensions['checkbox-radius'] : dimensions['checkbox-radius-ios']

/** Mixes two #RRGGBB colours the way CSS `color-mix(in srgb, a share%, b)` does. */
function mix(a: string, b: string, share: number) {
  const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16)
  return (
    '#' +
    [1, 3, 5]
      .map((at) => Math.round(channel(a, at) * share + channel(b, at) * (1 - share)))
      .map((value) => value.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  )
}

function palette(scheme: 'light' | 'dark') {
  const colors = tokens.colors[scheme]
  // The outline of an unchecked control, as design-tokens.css derives it.
  return { ...colors, 'control-outline': mix(colors['muted-foreground'], colors.card, 0.72) }
}

const palettes = { light: palette('light'), dark: palette('dark') }

export function useColorTheme(): 'light' | 'dark' {
  return useColorScheme() === 'dark' ? 'dark' : 'light'
}

export function useColors() {
  return palettes[useColorTheme()]
}
