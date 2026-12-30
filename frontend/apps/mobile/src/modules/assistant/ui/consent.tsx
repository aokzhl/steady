import { failureOf, failureReason, type Assistant } from '@steady/stores/assistant'
import ShieldCheck from 'lucide-react-native/icons/shield-check'
import { observer } from 'mobx-react-lite'
import { ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useCommand } from '@/shared/lib/use-command'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { spacing, useColors } from '@/shared/ui/theme'
import { heading, largestHeading, said, told } from './chat-text'
import { Working } from './talk'

type ConsentProps = {
  assistant: Assistant
  /** «Не сейчас». */
  onLater: () => void
  onSignIn: () => void
}

/** What is sent and to whom, in the words of the service, in place of the chat until the person agrees. */
export const Consent = observer(function Consent({ assistant, onLater, onSignIn }: ConsentProps) {
  const { consent, problem } = assistant
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const allowing = useCommand(assistant.allow)
  const failure = allowing.failure && failureOf(allowing.failure.error)
  const muted = colors['muted-foreground']
  const parts = consent && [
    ['Что отправляется', consent.sent],
    ['Кому', consent.recipientsNote],
    ['Что он меняет', consent.changes],
  ]
  return (
    <ScrollView
      testID="assistant-consent"
      alwaysBounceVertical={false}
      contentContainerStyle={{
        gap: spacing['space-3'],
        paddingTop: 26,
        paddingBottom: insets.bottom + spacing['space-6'],
        paddingLeft: Math.max(insets.left, spacing['space-5']),
        paddingRight: Math.max(insets.right, spacing['space-5']),
      }}
    >
      {parts ? (
        <>
          <ShieldCheck size={25} color={colors.primary} />
          <Text
            accessibilityRole="header"
            maxFontSizeMultiplier={largestHeading}
            style={heading(colors.foreground)}
          >
            Ассистенту нужны ваши задачи
          </Text>
          <Text style={{ ...said, color: colors.foreground }}>{consent.purpose}</Text>
          <View
            style={{
              gap: 11,
              paddingVertical: spacing['space-3'],
              borderTopWidth: 1,
              borderBottomWidth: 1,
              borderColor: colors.border,
            }}
          >
            {parts.map(([name, text]) => (
              <View key={name} style={{ gap: 2 }}>
                <Text style={{ ...said, color: colors.foreground, fontWeight: '600' }}>{name}</Text>
                <Text style={{ ...said, color: muted }}>{text}</Text>
              </View>
            ))}
          </View>
          {failure && (
            <Alert>
              {failure === 'conflict'
                ? 'Текст изменился. Прочитайте его ещё раз.'
                : failureReason('Не удалось сохранить согласие.', failure)}
            </Alert>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing['space-1'] }}>
            <Action
              label="Разрешить"
              testID="allow-assistant"
              disabled={allowing.isRunning}
              onPress={() => void allowing.run()}
            />
            <Action label="Не сейчас" variant="text" testID="not-now" onPress={onLater} />
          </View>
          <Text style={{ ...told, color: muted }}>Отключить можно в настройках в любой момент</Text>
        </>
      ) : problem ? (
        <>
          <Text style={{ ...told, color: muted }}>
            {failureReason('Не удалось открыть Ассистента.', problem)}
          </Text>
          {problem === 'signIn' && (
            <Action
              label="Войти"
              variant="secondary"
              testID="assistant-sign-in"
              onPress={onSignIn}
            />
          )}
        </>
      ) : (
        <Working words="Открываю Ассистента…" />
      )}
    </ScrollView>
  )
})
