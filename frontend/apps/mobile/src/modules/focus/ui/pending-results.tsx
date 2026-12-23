import { resultsQueueLabel } from '@steady/task-sync/time-results'
import CloudUpload from 'lucide-react-native/icons/cloud-upload'
import { Text, View } from 'react-native'
import { useMovingRows } from '@/shared/lib/moving-rows'
import { Action } from '@/shared/ui/action'
import { typography, useColors } from '@/shared/ui/theme'
import { sendResults, useResultsQueue } from '../model/results-queue'

/**
 * «2 результата ожидают отправки» of `owner` with «Повторить», or «Войти» for the session of the device that
 * sso has closed; nothing while none wait. Without `onSignIn` the sign-in is on screen already.
 */
export function PendingResults({
  owner,
  opening = 0,
  onSignIn,
}: {
  owner: string
  opening?: number
  onSignIn?: () => void
}) {
  const colors = useColors()
  const presses = useMovingRows()
  const queue = useResultsQueue(owner, opening)
  const label = queue && resultsQueueLabel(queue)
  if (!queue || label === null) return null
  return (
    <View
      testID="pending-results"
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: 10,
        paddingVertical: 3,
        paddingLeft: 14,
        paddingRight: 6,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 14,
        backgroundColor: colors.card,
      }}
    >
      <CloudUpload size={17} color={colors.primary} />
      <Text
        accessibilityLiveRegion="polite"
        style={{
          flexGrow: 1,
          flexShrink: 1,
          paddingVertical: 8,
          color: colors['muted-foreground'],
          fontSize: typography.label.size,
        }}
      >
        {label}
      </Text>
      {!queue.signInRequired ? (
        <Action
          label="Повторить"
          accessibilityLabel="Повторить отправку результатов"
          variant="link"
          centered
          testID="send-results"
          onPress={() => {
            // It takes no time, so a second quick tap would only ask for the same again.
            if (!presses.still()) return
            presses.moved()
            sendResults(owner)
          }}
        />
      ) : (
        onSignIn && (
          <Action
            label="Войти"
            variant="link"
            centered
            testID="sign-in-to-send"
            onPress={onSignIn}
          />
        )
      )}
    </View>
  )
}
