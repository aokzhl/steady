import { useEffect, useRef } from 'react'
import { Button } from '@/shared/ui/button'
import type { useNotice } from '../model/notice'

type AppNoticeProps = {
  notice: ReturnType<typeof useNotice>
  /** Takes the focus after an undo, unless the user came to it from a field. */
  focusList: () => void
}

/**
 * What the notice says, for a screen reader. It is always there and in one place, unlike the
 * notice itself: a screen reader tells only what changes in a status it knows.
 */
export function NoticeStatus({ notice: { notice, failed } }: Pick<AppNoticeProps, 'notice'>) {
  return (
    <div role="status" className="sr-only">
      {notice && (failed ? notice.failure : notice.label)}
    </div>
  )
}

/**
 * The notice at the bottom of the window: «Задача создана» with «Отменить». It never takes the
 * focus itself. Its place in the page is next to where the user works, so the keyboard reaches
 * «Отменить» before the notice goes away. `NoticeStatus` tells it to a screen reader.
 */
export function AppNotice({ notice: shown, focusList }: AppNoticeProps) {
  const { notice, failed, pending, hold, undo } = shown
  /** The field the user came to «Отменить» from. */
  const field = useRef<HTMLInputElement>(null)
  // Taken away with the focus on it, it gets no blur.
  useEffect(() => () => hold(false), [hold])
  return (
    notice && (
      <div
        role="group"
        aria-label="Уведомление"
        className="app-notice"
        onFocus={({ relatedTarget: from }) => {
          field.current = from instanceof HTMLInputElement ? from : null
          hold(true)
        }}
        onBlur={() => hold(false)}
      >
        <span>{failed ? notice.failure : notice.label}</span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          // It keeps the focus while the undo runs, for another try.
          aria-disabled={pending || undefined}
          onClick={async () => {
            if (!(await undo())) return
            hold(false)
            if (field.current?.isConnected) field.current.focus()
            else focusList()
          }}
        >
          {failed ? 'Повторить' : 'Отменить'}
        </Button>
      </div>
    )
  )
}
