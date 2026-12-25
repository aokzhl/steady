import { useEffect, useRef, useState } from 'react'
import { observer } from 'mobx-react-lite'
import { moving } from '@/shared/lib/motion'
import { Button } from '@/shared/ui/button'
import type { NoticeStore } from '../model/notice'

const rises = moving({
  to: { opacity: '0', translate: '0 14px' },
  motion: '--motion-shift',
  fade: '--motion-appear',
  // It may only go on in another place of the page.
  unless: '.app-notice:not([data-copy])',
})

type AppNoticeProps = {
  notice: NoticeStore
  /** Takes the focus after an undo, unless the user came to it from a field. */
  focusBack: () => void
}

/**
 * What the notice says, for a screen reader. It is always there and in one place, unlike the
 * notice itself: a screen reader tells only what changes in a status it knows.
 */
export const NoticeStatus = observer(function NoticeStatus({
  notice: { notice, failure },
}: Pick<AppNoticeProps, 'notice'>) {
  return (
    <div role="status" className="sr-only">
      {notice && (failure ?? notice.label)}
    </div>
  )
})

/**
 * The notice at the bottom of the window: «Задача создана» with «Отменить». It never takes the
 * focus itself. Its place in the page is next to where the user works, so the keyboard reaches
 * «Отменить» before the notice goes away. `NoticeStatus` tells it to a screen reader.
 */
export const AppNotice = observer(function AppNotice({ notice: shown, focusBack }: AppNoticeProps) {
  const { notice, failure, refused, pending, hold, undo } = shown
  /** Whether it has just come, and not from another place of the page. */
  const [isNew] = useState(() => performance.now() - shown.shownAt < 100)
  /** The field the user came to «Отменить» from. */
  const field = useRef<HTMLInputElement>(null)
  // Taken away with the focus on it, it gets no blur.
  useEffect(() => () => hold(false), [hold])
  return (
    notice && (
      <div
        ref={rises}
        data-placed={!isNew || undefined}
        role="group"
        aria-label="Уведомление"
        className="app-notice"
        onFocus={({ relatedTarget: from }) => {
          field.current = from instanceof HTMLInputElement ? from : null
          hold(true)
        }}
        onBlur={() => hold(false)}
      >
        <span>{failure ?? notice.label}</span>
        {!refused && notice.undo && (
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
              else focusBack()
            }}
          >
            {failure === null ? 'Отменить' : 'Повторить'}
          </Button>
        )}
      </div>
    )
  )
})
