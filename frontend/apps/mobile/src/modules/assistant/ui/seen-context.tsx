import { seenWords, type AssistantChat } from '@steady/stores/assistant'
import X from 'lucide-react-native/icons/x'
import { observer } from 'mobx-react-lite'
import { Pressable, Text, View } from 'react-native'
import { useColors } from '@/shared/ui/theme'

/** How high the mockups draw it with the letters of the system as they are. */
const height = 21

/** «Вижу: …» over the field of a message: what the Assistant is told of the screen, and × which hides it. */
export const SeenContext = observer(function SeenContext({
  chat: { context },
  largestLetters,
}: {
  chat: AssistantChat
  /** How much its letters grow with those of the system. */
  largestLetters: number
}) {
  const colors = useColors()
  const { shown, hide } = context
  if (!shown) return null
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        maxWidth: '100%',
        minHeight: height,
        flexDirection: 'row',
        alignItems: 'center',
        marginLeft: -5,
        paddingLeft: 8,
        borderRadius: 6,
        backgroundColor: colors.secondary,
      }}
    >
      <Text
        testID="assistant-seen"
        numberOfLines={1}
        maxFontSizeMultiplier={largestLetters}
        style={{ flexShrink: 1, color: colors['muted-foreground'], fontSize: 11.5, lineHeight: 17 }}
      >
        {seenWords(shown)}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Не показывать Ассистенту"
        testID="hide-seen"
        // The field of the message is right below.
        hitSlop={{ top: 15, bottom: 8, left: 10, right: 14 }}
        onPress={hide}
        style={{ paddingLeft: 6, paddingRight: 8, paddingVertical: 4 }}
      >
        <X size={12} color={colors['muted-foreground']} />
      </Pressable>
    </View>
  )
})
