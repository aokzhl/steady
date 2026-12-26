import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { isCalm, isMoving, motionOf, moving, startFrom } from '@/shared/lib/motion'

/** The sheet goes to the right; one that comes meanwhile goes on from where it is. */
const slides = moving({ to: { translate: '100% 0' }, motion: '--motion-sheet' }, (sheet) => {
  const leaving = document.querySelector<HTMLElement>('.inspector-sheet[data-copy]')
  if (!leaving) return
  startFrom(sheet, { translate: getComputedStyle(leaving).translate })
  leaving.remove()
})

type DetailsPlaceProps = {
  /** What is in it, so that another task shows softly in the open one; null while it is closed. */
  content: string | null
  children: ReactNode
}

/**
 * The place of the details and of the new task beside the list, which has the whole width while it is
 * closed. Below 1080 px it is not there: what it holds takes the place of the list.
 */
export const DetailsPlace = ({ content, children }: DetailsPlaceProps) => {
  const place = useRef<HTMLDivElement>(null)
  const shown = useRef<string | null>(null)
  const open = content !== null
  useLayoutEffect(() => {
    const element = place.current
    if (!element || !isMoving() || isCalm()) return
    // Only now: a window that changes its size takes the list along at once.
    element.dataset.moving = ''
    const timer = setTimeout(
      () => delete element.dataset.moving,
      motionOf('--motion-sheet').duration,
    )
    return () => clearTimeout(timer)
  }, [open])
  useLayoutEffect(() => {
    const before = shown.current
    shown.current = content
    if (before === null || content === null || before === content || !isMoving()) return
    place.current
      ?.querySelector('.task-details')
      ?.animate(
        { opacity: [0, 1], ...(isCalm() ? {} : { translate: ['0 5px', '0 0'] }) },
        motionOf('--motion-appear'),
      )
  }, [content])
  return (
    <div ref={place} className="inspector-place">
      {open && (
        <div ref={slides} className="inspector-sheet">
          {children}
        </div>
      )}
    </div>
  )
}
