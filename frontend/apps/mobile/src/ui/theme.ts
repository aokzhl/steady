import { useColorScheme } from 'react-native'
import tokens from '../../../../../design/steady-focus/shadcn-prototype/src/design-tokens-platforms.json'

export const { spacing, typography, dimensions } = tokens
export function useColors() {
  return tokens.colors[useColorScheme() === 'dark' ? 'dark' : 'light']
}
