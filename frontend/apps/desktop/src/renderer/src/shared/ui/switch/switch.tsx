type SwitchProps = {
  /** What it switches; a click on it does too. */
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

/** A setting that is on or off, with its name in the same row: a native checkbox, so Space works. */
export const Switch = ({ label, checked, onChange }: SwitchProps) => (
  <label className="switch-line">
    {label}
    <input
      type="checkbox"
      role="switch"
      checked={checked}
      onChange={({ target }) => onChange(target.checked)}
    />
  </label>
)
