import type { PropsWithChildren } from 'react'
import { Modal } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Screen } from './screen'
import { useColors } from './theme'

export function FormSheet({
  title,
  visible,
  onClose,
  children,
}: PropsWithChildren<{ title: string; visible: boolean; onClose: () => void }>) {
  const colors = useColors()
  return (
    <Modal visible={visible} presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}>
        <Screen title={title} insetAdjustment="never">
          {children}
        </Screen>
      </SafeAreaView>
    </Modal>
  )
}
