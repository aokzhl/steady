import { Component, createRef, type ReactNode } from 'react'
import { endWith, isCalm, isMoving, motionOf, silence } from '@/shared/lib/motion'

/** How long what was there goes away before the new shows, in ms: two texts are never seen through each other. */
const leaveFor = 70

/** A copy of what is seen of `region`: the rows out of sight keep only their height. */
function copyOf(region: HTMLElement) {
  const { top, bottom } = region.getBoundingClientRect()
  const edge = { top: Math.max(top, 0), bottom: Math.min(bottom, window.innerHeight) }
  const heights = new Map<Node, number>()
  for (const fold of region.querySelectorAll('.fold')) {
    const rect = fold.getBoundingClientRect()
    if (rect.bottom < edge.top || rect.top > edge.bottom) heights.set(fold, rect.height)
  }
  const copy = (node: Node): Node => {
    const same = node.cloneNode(false)
    const height = heights.get(node)
    if (height !== undefined) (same as HTMLElement).style.height = `${height}px`
    else for (const child of node.childNodes) same.appendChild(copy(child))
    return same
  }
  return copy(region) as HTMLElement
}

/** The colour behind an element. */
function backgroundOf(element: HTMLElement | null) {
  for (let behind = element; behind; behind = behind.parentElement) {
    const { backgroundColor } = getComputedStyle(behind)
    if (!/^(transparent|rgba\(.*, 0\))$/.test(backgroundColor)) return backgroundColor
  }
  return 'transparent'
}

/** Lays what `region` shows over it in the colour behind it: that goes first, then the colour. */
function coverOf(region: HTMLElement, isPage: boolean) {
  const { left, top, width, height } = region.getBoundingClientRect()
  if (width === 0 || height === 0) return null
  const cover = document.createElement('div')
  cover.className = 'swap-cover'
  cover.dataset.page = String(isPage)
  Object.assign(cover.style, {
    // What comes is lifted from below, so it may reach under the place.
    ...{ left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height + 8}px` },
    background: backgroundOf(region),
  })
  // Less motion leaves only what appears.
  if (!isCalm()) {
    const copy = copyOf(region)
    Object.assign(copy.style, {
      ...{ width: '100%', height: `${height}px`, margin: '0', transition: 'none' },
    })
    cover.append(copy)
  }
  silence(cover)
  return { cover, scrolled: region.scrollTop }
}

/** Lifts what has come into its place. What is fixed to the window does not move with it. */
function lift(region: HTMLElement | null) {
  for (const child of region?.children ?? [])
    if (!child.matches('.app-notice') && !child.querySelector('.app-notice'))
      child.animate({ translate: ['0 7px', '0 0'] }, motionOf('--motion-shift'))
}

type SwapProps = {
  /** What it shows; another value is another content. */
  of: string
  className?: string
  /** The page of the window: it holds `main`, whichever element that is, in the grid of the window. */
  page?: boolean
  children: ReactNode
}

type Covered = ReturnType<typeof coverOf>

/**
 * A place whose content changes as a whole: the one of before goes in a moment and the new one shows after
 * it. Only a cover over the place moves, so the new content is there and takes the focus at once. Another change
 * meanwhile goes on under the cover as it is.
 */
export class Swap extends Component<SwapProps> {
  private readonly root = createRef<HTMLDivElement>()
  private cover: HTMLElement | null = null

  private region() {
    const root = this.root.current
    return this.props.page ? (root?.querySelector<HTMLElement>(':scope > main') ?? null) : root
  }

  override getSnapshotBeforeUpdate(previous: SwapProps): Covered {
    if (previous.of === this.props.of || !isMoving()) return null
    // The cover of the page, or one that still hides this place, is over the new content already.
    if (this.cover?.isConnected || document.querySelector('.swap-cover[data-page=true]'))
      return null
    const region = this.region()
    return region && coverOf(region, this.props.page === true)
  }

  override componentDidUpdate(_props: SwapProps, _state: unknown, covered: Covered) {
    if (!covered) return
    const { cover, scrolled } = covered
    this.cover = cover
    ;(this.root.current?.closest('[data-window]') ?? document.body).append(cover)
    const copy = cover.firstElementChild
    if (copy) copy.scrollTop = scrolled
    copy?.animate({ opacity: [1, 0] }, { duration: leaveFor, fill: 'forwards' })
    const delay = copy ? leaveFor : 0
    const timing = { delay, fill: 'both' } as const
    endWith(cover, [
      cover.animate({ opacity: [1, 0] }, { ...motionOf('--motion-appear'), ...timing }),
    ])
    if (copy) setTimeout(() => lift(this.region()), delay)
  }

  override render() {
    const { className, page, children } = this.props
    return (
      <div ref={this.root} className={page ? 'contents' : className}>
        {children}
      </div>
    )
  }
}
