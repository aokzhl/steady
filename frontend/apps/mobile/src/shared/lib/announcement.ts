import { AccessibilityInfo } from 'react-native'

/** VoiceOver or TalkBack tells the text after what it is telling now. */
export function announce(text: string) {
  AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
}
