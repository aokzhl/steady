import type { PropsWithChildren, ReactNode } from 'react'
import { Text, useWindowDimensions, View, type ViewProps } from 'react-native'
import { spacing, useColors } from '@/shared/ui/theme'
import { largeLetters, largestHeading, said, told } from './chat-text'

// The surface of every card in the chat, of a change as well as of an answer.

/** The room between the edge of a card and what is in it. */
export const cardPadding = 13

export const Card = ({ style, ...props }: ViewProps) => {
  const colors = useColors()
  return (
    <View
      {...props}
      style={[
        {
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: colors.input,
          borderRadius: 12,
          backgroundColor: colors.card,
        },
        style,
      ]}
    />
  )
}

type CardTitleProps = PropsWithChildren<{
  icon?: ReactNode
  /** How much there is in it. */
  size?: string | number | null
}>

export const CardTitle = ({ icon, size = null, children }: CardTitleProps) => {
  const colors = useColors()
  const isLarge = useWindowDimensions().fontScale > largeLetters
  return (
    <View
      style={{
        flexDirection: 'row',
        // Beside a long size large letters would break the title inside the word.
        flexWrap: isLarge ? 'wrap' : 'nowrap',
        alignItems: 'center',
        gap: 7,
        paddingTop: 10,
        paddingBottom: spacing['space-1'],
        paddingHorizontal: cardPadding,
      }}
    >
      {icon}
      <Text
        accessibilityRole="header"
        maxFontSizeMultiplier={largestHeading}
        style={{ ...said, flexShrink: 1, color: colors.foreground, fontWeight: '600' }}
      >
        {children}
      </Text>
      {size !== null && (
        <Text
          numberOfLines={1}
          style={{ ...told, flexShrink: 1, color: colors['muted-foreground'], fontSize: 12 }}
        >
          {size}
        </Text>
      )}
    </View>
  )
}
