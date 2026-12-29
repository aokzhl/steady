import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'

/** «Было → стало». */
export const Turned = ({ was, now }: { was: ReactNode; now: ReactNode }) => (
  <>
    <s>{was}</s>
    <ArrowRight aria-label="станет" />
    {now}
  </>
)
