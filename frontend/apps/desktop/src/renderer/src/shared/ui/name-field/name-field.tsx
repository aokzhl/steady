import { useEffect, useId, useRef, type ReactNode } from 'react'
import type { NameEdit, NameKeeper } from '@steady/task-sync/name-keeper'
import { Input } from '@/shared/ui/input'

type NameFieldProps = {
  edit: NameEdit
  names: Pick<NameKeeper, 'change' | 'save' | 'cancel'>
  label: string
  placeholder?: string
  /** What stays before the field, as the dot of the project. */
  children?: ReactNode
  className: string
  /** Enter or Escape closed the field, so the focus goes back to where it opened from. */
  onClosed: () => void
}

/**
 * A name typed in its place, as of a project: Enter or leaving the field for another place of
 * the window saves it, Escape gives it up. A name that is not valid or could not be written stays with the reason.
 */
export const NameField = ({
  edit: { name, problem, saving },
  names,
  label,
  placeholder,
  children,
  className,
  onClosed,
}: NameFieldProps) => {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.select(), [])
  return (
    <div className={className}>
      {children}
      <Input
        ref={input}
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? id : undefined}
        placeholder={placeholder}
        autoComplete="off"
        value={name}
        readOnly={saving}
        onChange={(event) => names.change(event.target.value)}
        onBlur={() => {
          // Another app takes the focus from the window, not the user from the name.
          if (document.hasFocus()) void names.save(false)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            void names.save(true).then((saved) => saved && onClosed())
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            names.cancel()
            onClosed()
          }
        }}
      />
      {problem && (
        <p id={id} role="alert" className="name-problem">
          {problem}
        </p>
      )}
    </div>
  )
}
