import { useLayoutEffect, useRef } from 'react'
import { isMoving } from '@/shared/lib/motion'

type MarkProps = {
  className: string
  /** What it marks inside its parent, as a selector. */
  at: string
  /** Tells that another one is marked. */
  of: string
}

/**
 * The mark of the chosen one of several, which moves to the next one. It is under them in their parent, and
 * follows its one without a motion as the place around that changes.
 */
export const Mark = ({ className, at, of }: MarkProps) => {
  const mark = useRef<HTMLElement>(null)
  /** Where it is, so that a change elsewhere does not end its motion. */
  const placed = useRef<string | null>(null)
  useLayoutEffect(() => {
    const element = mark.current
    const parent = element?.parentElement
    if (!element || !parent) return
    const place = (moves: boolean) => {
      const target = parent.querySelector<HTMLElement>(at)
      element.hidden = target === null
      if (!target) return
      const [to, from] = [target.getBoundingClientRect(), parent.getBoundingClientRect()]
      const x = to.left - from.left - parent.clientLeft + parent.scrollLeft
      const y = to.top - from.top - parent.clientTop + parent.scrollTop
      const next = [x, y, to.width, to.height].join()
      if (next === placed.current) return
      element.style.transition = moves ? '' : 'none'
      element.style.translate = `${x}px ${y}px`
      element.style.width = `${to.width}px`
      element.style.height = `${to.height}px`
      placed.current = next
    }
    place(placed.current !== null && !element.hidden && isMoving())
    /** Whatever changes around it takes it along at once. */
    const follow = () => place(false)
    const sizes = new ResizeObserver(follow)
    sizes.observe(parent)
    const nodes = new MutationObserver(follow)
    nodes.observe(parent, { childList: true, subtree: true })
    return () => {
      sizes.disconnect()
      nodes.disconnect()
    }
  }, [at, of])
  return <i ref={mark} aria-hidden className={className} />
}
