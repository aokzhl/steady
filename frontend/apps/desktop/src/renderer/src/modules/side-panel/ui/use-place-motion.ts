import { useLayoutEffect, useRef } from 'react'
import { isCalm, isMoving, motionOf } from '@/shared/lib/motion'

/** The ref of a place beside the workspace, which gives it its room softly as the place opens and closes. */
export function usePlaceMotion(isOpen: boolean) {
  const place = useRef<HTMLDivElement>(null)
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
  }, [isOpen])
  return place
}
