import * as CheckboxPrimitive from '@radix-ui/react-checkbox'
import { useState, type ComponentProps } from 'react'
import { cn } from '../lib/utils'

/**
 * A shadcn-style checkbox: a button with the checkbox role, sized by the compact tokens. Its mark is drawn
 * once the user has pressed it, or with `own` where they mark the same elsewhere.
 */
export function Checkbox({
  className,
  own = false,
  onCheckedChange,
  ...props
}: ComponentProps<typeof CheckboxPrimitive.Root> & { own?: boolean }) {
  const [pressed, setPressed] = useState(false)
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      data-own={own || pressed || undefined}
      className={cn(
        'peer size-(--checkbox-compact) shrink-0 cursor-pointer rounded-(--checkbox-radius) border border-control-outline shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:bg-input/30 dark:data-[state=checked]:bg-primary',
        className,
      )}
      onCheckedChange={(checked) => {
        setPressed(true)
        onCheckedChange?.(checked)
      }}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        forceMount
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current"
      >
        {/* The check of Lucide from its left end, which is drawn first. */}
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="size-3.5 fill-none stroke-current stroke-[2.5]"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path pathLength={1} d="m4 12 5 5L20 6" />
        </svg>
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}
