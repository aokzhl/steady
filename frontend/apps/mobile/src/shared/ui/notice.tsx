import { useMutation } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import { AccessibilityInfo, Pressable, Text, useWindowDimensions, View } from 'react-native'
import { Swap } from './appear'
import { spacing, touchTarget, useColors } from './theme'

/** What a command just did, with the way to undo it, or why it did nothing. */
export type Notice = { label: string } & (Undoable | { undo: null })

type Undoable = {
  /** What to tell when it could not be undone. */
  failure: string
  /** Why it cannot be undone at all, told instead of `failure`; null when trying again may help. */
  refusal?: (error: unknown) => string | null
  undo: () => Promise<void>
}

/** How long a notice stays, in ms, as in the design. */
const shownFor = 5_500
/** With a screen reader on it takes longer to hear the notice and to reach its button. */
const shownForReader = 60_000

/** How high the mockups draw «Отменить»; its touch target reaches past it. */
const undoHeight = 24

/** Whether VoiceOver or TalkBack is on. */
function useScreenReader() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    let active = true
    const changed = AccessibilityInfo.addEventListener('screenReaderChanged', setOn)
    void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
      if (active) setOn(enabled)
    })
    return () => {
      active = false
      changed.remove()
    }
  }, [])
  return on
}

/**
 * The only notice of a screen: a new one takes its place, and it goes away by itself or once it
 * is undone. Its time starts anew when it could not be undone, so the user can try again.
 */
export function useNotice() {
  const [notice, setNotice] = useState<Notice | null>(null)
  const [inSheet, setInSheet] = useState(false)
  const reader = useScreenReader()
  const { mutate, variables, isPending, isError, error, submittedAt } = useMutation({
    mutationFn: async ({ undo }: Notice) => undo?.(),
    onSuccess: (_result, undone) => setNotice((shown) => (shown === undone ? null : shown)),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  // The outcome of an earlier notice says nothing about this one.
  const own = notice !== null && variables === notice
  const pending = own && isPending
  const failed = own && isError
  const refusal = failed && notice.undo ? (notice.refusal?.(error) ?? null) : null
  const text = notice && (refusal ?? (failed && notice.undo ? notice.failure : notice.label))
  // A try can fail before the notice was ever drawn as pending; each one is told and timed anew.
  const attempt = own ? submittedAt : 0
  useEffect(() => {
    if (notice === null || pending) return
    const timer = setTimeout(() => setNotice(null), reader ? shownForReader : shownFor)
    return () => clearTimeout(timer)
  }, [notice, pending, reader, attempt])
  useEffect(() => {
    // The sheet that closes as the notice comes is announced too, so the notice waits for it.
    if (notice !== null && text !== null && !pending)
      AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
  }, [notice, text, pending, attempt])
  return {
    /** What the notice says now; null without one. */
    text,
    failed,
    /** Nothing is left to undo, so the notice has no button. */
    final: refusal !== null || notice?.undo === null,
    pending,
    show: setNotice,
    undo: useCallback(() => {
      if (notice !== null && !pending) mutate(notice)
    }, [notice, pending, mutate]),
    /** Whether an open sheet shows the notice instead of the screen under it. */
    inSheet,
    setInSheet,
  }
}

/**
 * The notice at the bottom of a screen or, with `sheet`, of the sheet over it: «Задача создана»
 * with «Отменить». It never takes the focus.
 */
export function NoticeBar({
  notice,
  sheet = false,
}: {
  notice: ReturnType<typeof useNotice>
  sheet?: boolean
}) {
  const colors = useColors()
  const { text, failed, final, pending, undo, inSheet, setInSheet } = notice
  // Beside «Отменить» the largest text would have room for a letter in a line.
  const stacked = useWindowDimensions().fontScale > 1.6
  useEffect(() => {
    if (!sheet) return
    setInSheet(true)
    return () => setInSheet(false)
  }, [sheet, setInSheet])
  const font = { color: colors['popover-foreground'], fontSize: 12, lineHeight: 18 } as const
  return (
    <Swap id={text === null || inSheet !== sheet ? null : 'notice'} rises>
      <View
        testID="notice"
        style={{
          maxWidth: 290,
          flexDirection: stacked ? 'column' : 'row',
          alignItems: stacked ? 'flex-start' : 'center',
          gap: stacked ? 0 : 10,
          paddingVertical: 6,
          paddingHorizontal: 10,
          borderWidth: 1,
          borderColor: colors['shell-edge'],
          borderRadius: 10,
          backgroundColor: colors.popover,
          boxShadow: '0 8px 26px #07081055',
        }}
      >
        <Text style={[font, { flexShrink: 1 }]}>{text}</Text>
        {!final && (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: pending }}
            testID="notice-undo"
            disabled={pending}
            onPress={undo}
            hitSlop={(touchTarget - undoHeight) / 2}
            style={({ pressed }) => ({
              minHeight: undoHeight,
              justifyContent: 'center',
              paddingHorizontal: spacing['space-2'],
              borderRadius: 8,
              backgroundColor: pressed ? colors.accent : 'transparent',
              opacity: pending ? 0.5 : 1,
            })}
          >
            <Text style={[font, { fontWeight: '500' }]}>{failed ? 'Повторить' : 'Отменить'}</Text>
          </Pressable>
        )}
      </View>
    </Swap>
  )
}
