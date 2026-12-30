import { fullAddress, replyBlocks } from '@steady/stores/assistant'
import type { NoteSpan } from '@steady/task-sync/task-note'
import { memo, useState } from 'react'
import { Alert as SystemDialog, Keyboard, Linking, Text, View } from 'react-native'
import { Action } from '@/shared/ui/action'
import { Sheet } from '@/shared/ui/sheet'
import { spacing, useColors } from '@/shared/ui/theme'
import { said } from './chat-text'

/** The formatted text of a reply. */
export const ReplyText = memo(function ReplyText({ text }: { text: string }) {
  const colors = useColors()
  const [address, setAddress] = useState<string | null>(null)
  const open = (link: string) => {
    Keyboard.dismiss()
    setAddress(fullAddress(link))
  }
  const letters = { ...said, color: colors.foreground }
  return (
    <View style={{ gap: spacing['space-2'] }}>
      {replyBlocks(text).map((block, index) => {
        if (block.kind === 'text')
          return (
            <Text key={index} style={letters}>
              {block.lines.map((spans, at) => (
                <Text key={at}>
                  {at > 0 && '\n'}
                  <Spans spans={spans} onLink={open} />
                </Text>
              ))}
            </Text>
          )
        return (
          <View key={index} style={{ gap: 2 }}>
            {block.lines.map((spans, at) => (
              <View key={at} style={{ flexDirection: 'row', gap: spacing['space-2'] }}>
                <Text style={letters}>
                  {block.kind === 'bullet' ? '•' : `${block.start + at}.`}
                </Text>
                <Text style={{ ...letters, flex: 1 }}>
                  <Spans spans={spans} onLink={open} />
                </Text>
              </View>
            ))}
          </View>
        )
      })}
      {address !== null && <LinkSheet address={address} onClose={() => setAddress(null)} />}
    </View>
  )
})

type SpansProps = { spans: readonly NoteSpan[]; onLink: (address: string) => void }

const Spans = ({ spans, onLink }: SpansProps) => {
  const colors = useColors()
  return spans.map(({ text, bold, link }, index) => (
    <Text
      key={index}
      {...(link ? { accessibilityRole: 'link' as const, onPress: () => onLink(link) } : {})}
      style={{
        fontWeight: bold ? '700' : undefined,
        color: link ? colors.primary : undefined,
        textDecorationLine: link ? 'underline' : 'none',
      }}
    >
      {text}
    </Text>
  ))
}

/**
 * Where a link of a reply leads. Its words may say anything, also what a stranger has put into a note, so the
 * full address shows first, and only «Открыть» goes there.
 */
const LinkSheet = ({ address, onClose }: { address: string; onClose: () => void }) => {
  const colors = useColors()
  return (
    <Sheet
      title="Адрес ссылки"
      testID="link-address"
      onClose={onClose}
      footer={
        <Action
          label="Открыть"
          testID="open-link"
          onPress={() => {
            onClose()
            void Linking.openURL(address).catch(() =>
              SystemDialog.alert('Не удалось открыть ссылку', address),
            )
          }}
        />
      }
    >
      <Text selectable style={{ ...said, color: colors.foreground }}>
        {address}
      </Text>
    </Sheet>
  )
}
