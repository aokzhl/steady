import { Platform, useColorScheme } from 'react-native'
import tokens from '../../../../../../design/steady-focus/shadcn-prototype/src/design-tokens-platforms.json'

export const { dimensions, spacing, typography } = tokens

/** The touch target of the platform: 44 pt on iOS, 48 dp on Android. */
export const touchTarget =
  Platform.OS === 'android'
    ? tokens.platforms.Android.controlTarget
    : tokens.platforms.iPhone.controlTarget

/** How much of the bottom inset of an iPhone what floats there takes; the home indicator stays under it. */
export const homeIndicator = 14

/**
 * How high the phone mockups draw a button or the checkbox column. The touch target stays the
 * platform's: `touchSlop` reaches past the drawn edge up to it.
 */
export const controlHeight = 40
export const touchSlop = (touchTarget - controlHeight) / 2

/**
 * How much of a scrolled content is there at least, however high the keyboard is: Android takes the focus
 * from a field in a view without a height, and with it what is typed.
 */
export const leastScroll = touchTarget + spacing['space-2']

/** How much the letters of a line of values grow with those of the system: its longest words still fit. */
export const largestValue = 2.4
/** The same for a heading: larger than this «Ассистенту» would break inside the word. */
export const largestHeading = 2.2

/** The floating «＋» of a list, as the phone mockups draw it on each platform. */
export const floatingSize = Platform.OS === 'android' ? 56 : 54
export const floatingRadius = Platform.OS === 'android' ? 17 : 19

/** The corner radius of a card: the phone mockups round it more on iPhone than on Android. */
export const surfaceRadius =
  Platform.OS === 'android'
    ? dimensions['surface-radius-android']
    : dimensions['surface-radius-ios']

/** The large title of a phone screen; the Mac keeps `typography.screen`. */
export const screenTitle = typography['screen-phone']

/** The corner radius of a checkbox square, which differs between iOS and Android. */
export const checkboxRadius =
  Platform.OS === 'android' ? dimensions['checkbox-radius'] : dimensions['checkbox-radius-ios']

/**
 * What dims the screen under a sheet or a drawer: nearly black in both themes, as the mockups draw
 * it. Not pure black: on iOS 27 a drawer opened after a sheet over a neutral grey or black backdrop
 * was missing from the accessibility tree, which VoiceOver and Maestro read.
 */
export const backdrop = tokens.colors.dark['shadow-color'] + '80'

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

/** The highlight of a note in both themes, as the editor of the note tells colours. */
export const noteMarkers: readonly string[] = [
  palettes.light['note-highlight'],
  palettes.dark['note-highlight'],
]

export function useColorTheme(): 'light' | 'dark' {
  return useColorScheme() === 'dark' ? 'dark' : 'light'
}

export function useColors() {
  return palettes[useColorTheme()]
}
