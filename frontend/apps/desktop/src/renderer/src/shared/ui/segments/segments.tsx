import { useId, type ComponentType, type ReactNode } from 'react'
import { Mark } from '@/shared/ui/motion'

type SegmentsProps<Value extends string> = {
  /** What is chosen, for assistive technologies. */
  label: string
  options: readonly { value: Value; name: string; Icon?: ComponentType<{ 'aria-hidden': true }> }[]
  /** The chosen one; none of the options while the choice is elsewhere, as in `children`. */
  value: string
  onChange: (value: Value) => void
  disabled?: boolean
  /** What stands after the options in the same frame, as a menu with more of them. */
  children?: ReactNode
}

/** One of a few values in a row: native radio buttons, so the arrows and Tab work as in any. */
export const Segments = <Value extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  children,
}: SegmentsProps<Value>) => {
  const group = useId()
  return (
    <div className="segments">
      <Mark
        className="segments-mark"
        at=".segment:has(:checked), .segment-menu[data-chosen]"
        of={value}
      />
      <div role="radiogroup" aria-label={label} className="contents">
        {options.map((option) => (
          <label key={option.value} className="segment">
            <input
              type="radio"
              name={group}
              checked={option.value === value}
              disabled={disabled}
              onChange={() => onChange(option.value)}
            />
            {option.Icon && <option.Icon aria-hidden />}
            {option.name}
          </label>
        ))}
      </div>
      {children}
    </div>
  )
}
