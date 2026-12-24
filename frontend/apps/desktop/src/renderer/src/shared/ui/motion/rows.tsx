import { Component, createRef, type ReactNode } from 'react'
import { endWith, isCalm, motionOf, silence, startFrom } from '@/shared/lib/motion'

/** More rows than these at once are another list, which does not move row by row. */
const mostRows = 12

/** One of `Rows`: what it holds opens and folds with it. */
export function Fold({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div className="fold" data-fold={id}>
      <div className="fold-content">{children}</div>
    </div>
  )
}

/** The part of its height a fold in the middle of its motion shows. */
function partOf(fold: HTMLElement) {
  const height = fold.firstElementChild?.scrollHeight ?? 0
  return height > 0 ? Math.min(fold.offsetHeight / height, 1) : 0
}

const isLeaving = ({ dataset }: HTMLElement) => dataset.leaving !== undefined

/** The folds before an update, with the part each one that is opening shows. */
type Before = { folds: HTMLElement[]; opening: ReadonlyMap<HTMLElement, number> }

/** Opens a fold that has come, from the part `from` of its height. */
function open(fold: HTMLElement, from: number) {
  fold.dataset.coming = ''
  startFrom(fold, { gridTemplateRows: `${from}fr`, opacity: '0' })
  const stay = () => delete fold.dataset.coming
  const animations = fold.getAnimations({ subtree: true })
  void Promise.all(animations.map(({ finished }) => finished)).then(stay, stay)
}

/** Closes a fold that is gone and takes it away. */
function close(fold: HTMLElement, from: number) {
  delete fold.dataset.coming
  silence(fold)
  fold.dataset.leaving = ''
  // The mark that has sent it away is drawn first.
  const marked = fold.querySelector('[data-own][data-state=checked]') !== null
  const timing = { delay: marked ? 230 : 0, fill: 'both' } as const
  endWith(fold, [
    fold.animate(
      { gridTemplateRows: [`${from}fr`, '0fr'] },
      { ...motionOf('--motion-shift'), ...timing },
    ),
    fold.animate({ opacity: [1, 0] }, { ...motionOf('--motion-appear'), ...timing }),
  ])
}

type RowsProps = {
  /** What the rows are of; the ones of another one take their place without a motion. */
  of: string
  className?: string
  /** Each is a `Fold`. */
  children: ReactNode
}

/**
 * Rows that make room for a new one and close over one that goes, whoever has changed them. The row itself is
 * gone at once: what folds is the element it leaves behind, so nothing waits for it. A row that comes back
 * meanwhile goes on from the height it has.
 */
export class Rows extends Component<RowsProps> {
  private readonly root = createRef<HTMLDivElement>()

  override getSnapshotBeforeUpdate(): Before {
    const folds = [...(this.root.current?.children ?? [])] as HTMLElement[]
    const opening = folds.filter(({ dataset }) => dataset.coming !== undefined)
    return { folds, opening: new Map(opening.map((fold) => [fold, partOf(fold)])) }
  }

  override componentDidUpdate(
    previous: RowsProps,
    _state: unknown,
    { folds: before, opening }: Before,
  ) {
    const root = this.root.current
    if (!root) return
    if (previous.of !== this.props.of) {
      for (const fold of before) if (isLeaving(fold)) fold.remove()
      return
    }
    const known = new Set(before)
    const gone = before.filter((fold) => !fold.isConnected && !isLeaving(fold))
    const come = ([...root.children] as HTMLElement[]).filter((fold) => !known.has(fold))
    if (gone.length + come.length === 0) return
    if (document.hidden || isCalm() || gone.length + come.length > mostRows) return
    const leaving = before.filter(isLeaving)
    for (const fold of come) {
      const same = leaving.find(({ dataset }) => dataset.fold === fold.dataset.fold)
      open(fold, same ? partOf(same) : 0)
      same?.remove()
    }
    for (const fold of gone) {
      const at = before.indexOf(fold)
      const over = before
        .slice(0, at)
        .reverse()
        .find(({ parentNode }) => parentNode === root)
      if (over) over.after(fold)
      else root.prepend(fold)
      close(fold, opening.get(fold) ?? 1)
    }
  }

  override render() {
    const { className, children } = this.props
    return (
      <div ref={this.root} className={className}>
        {children}
      </div>
    )
  }
}
