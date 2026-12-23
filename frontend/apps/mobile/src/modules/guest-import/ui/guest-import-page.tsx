import {
  guestImportAlmost,
  guestImportFailed,
  guestImportGoing,
  guestImportLines,
  guestImportNote,
  guestImportNotLeft,
  guestImportTitle,
  guestImportUnread,
  guestImportWaits,
} from '@steady/task-sync/guest-import'
import { observer } from 'mobx-react-lite'
import { useState } from 'react'
import { Modal, Text, View } from 'react-native'
import { accountStore } from '@/modules/account'
import { Action } from '@/shared/ui/action'
import { Alert } from '@/shared/ui/alert'
import { Screen } from '@/shared/ui/screen'
import { surfaceRadius, typography, useColors } from '@/shared/ui/theme'
import { PageBar } from '@/shared/ui/top-bar'
import { useNoWindows } from '@/shared/ui/window'
import { guestImports, type GuestImport } from '../model/guest-import'

/** What is still to move: nothing once the account has it. */
const offered = ({ begun, offer }: GuestImport) => (begun === 'taken' ? null : offer)

const failure = ({ step, begun, notLeft }: GuestImport) => {
  if (notLeft) return guestImportNotLeft
  if (step === 'unread') return guestImportUnread
  if (step !== 'failed') return null
  return begun === 'taken' ? guestImportAlmost : guestImportFailed
}

/**
 * Offers a guest who has signed in to move into the account, over whatever screen is open, once no sheet or
 * menu is, and tells how a
 * move goes. «←» and the system back close it, but not in the middle of a move, which goes on to its end.
 */
export const GuestImportPage = observer(function GuestImportPage() {
  const colors = useColors()
  const { shown, canMove } = guestImports
  const noWindows = useNoWindows()
  /** Once it is on screen it stays there. */
  const [open, setOpen] = useState(false)
  if (open && !shown) setOpen(false)
  if (!open && shown && noWindows) setOpen(true)
  if (!shown || !open) return null
  const { step, begun } = shown
  const moving = step === 'moving'
  const offer = offered(shown)
  const problem = failure(shown)
  const email = accountStore.account?.email ?? accountStore.lapsed?.email ?? null
  const close = () => guestImports.close()
  const note = {
    color: colors['muted-foreground'],
    fontSize: typography.body.size + 1,
    lineHeight: typography.body.lineHeight + 2,
  }
  return (
    <Modal
      visible
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
    >
      <Screen bar={<PageBar title="Гостевые данные" disabled={moving} onBack={close} />}>
        <Text
          accessibilityRole="header"
          testID="guest-import"
          style={{
            color: colors.foreground,
            fontSize: 21,
            lineHeight: 26,
            fontWeight: '700',
            letterSpacing: -0.6,
          }}
        >
          {step === 'unread' || begun ? guestImportGoing : guestImportTitle}
        </Text>
        {offer && (
          <>
            <Text style={note}>
              {email !== null && (
                <>
                  Вы вошли как{' '}
                  <Text style={{ color: colors.foreground, fontWeight: '600' }}>{email}</Text>
                  {'. '}
                </>
              )}
              {guestImportNote}
            </Text>
            <View
              style={{
                borderWidth: 1,
                borderColor: colors.border,
                borderRadius: surfaceRadius,
                backgroundColor: colors.card,
              }}
            >
              {guestImportLines(offer).map(({ name, value }, index) => (
                <View
                  key={name}
                  accessible
                  accessibilityLabel={`${name}: ${value}`}
                  testID="guest-import-line"
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    gap: 8,
                    paddingVertical: 14,
                    paddingHorizontal: 16,
                    borderTopWidth: index === 0 ? 0 : 1,
                    borderTopColor: colors.border,
                  }}
                >
                  <Text style={note}>{name}</Text>
                  <Text style={[note, { color: colors.foreground, fontWeight: '600' }]}>
                    {value}
                  </Text>
                </View>
              ))}
            </View>
          </>
        )}
        {problem !== null && <Alert>{problem}</Alert>}
        {!canMove && <Text style={note}>{guestImportWaits}</Text>}
        <Action
          wide
          label={moving ? 'Переносим…' : problem !== null ? 'Повторить' : 'Перенести'}
          testID="move-guest"
          disabled={moving || !canMove}
          onPress={() => void guestImports.move()}
        />
        {step === 'unread' ? (
          // Nothing was asked, so there is nothing to refuse.
          <Action wide label="Закрыть" variant="text" testID="close-guest" onPress={close} />
        ) : (
          // With everything in the account there is nothing to leave.
          begun !== 'taken' && (
            <Action
              wide
              label="Оставить в гостевом режиме"
              variant="text"
              testID="leave-guest"
              disabled={moving}
              onPress={() => void guestImports.leave()}
            />
          )
        )}
      </Screen>
    </Modal>
  )
})
