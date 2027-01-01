import { tooManyRequests } from '@steady/stores'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { announce } from '@/shared/lib/announcement'
import { Action } from '@/shared/ui/action'
import { Lead, Strong } from './account-fields'

/** Where the code is to be found. `sent` tells how many letters sso has just sent; without one an earlier may do. */
export function CodeNote({
  email,
  sent,
  before,
  after,
}: {
  email: string
  sent: number
  before?: ReactNode
  after?: ReactNode
}) {
  useEffect(() => {
    if (sent > 0) announce(`Код из 6 цифр отправлен на ${email}.`)
  }, [sent, email])
  return (
    <Lead>
      {before}
      {sent > 0 ? 'Код из 6 цифр отправлен на ' : 'Введите последний код, отправленный на '}
      <Strong>{email}</Strong>.{after}
    </Lead>
  )
}

const resendLabel = 'Отправить код ещё раз'

/** «Отправить код ещё раз», once sso would send one. `key` it by `until`. */
export function Resend({
  until,
  disabled,
  onPress,
}: {
  until: number
  disabled: boolean
  onPress: () => void
}) {
  const [now, setNow] = useState(Date.now)
  const left = Math.max(0, Math.ceil((until - now) / 1000))
  const waits = left > 0
  useEffect(() => {
    if (!waits) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [waits])
  // Until a minute is left the limit stands in place of the button.
  const limit = left > 60 ? tooManyRequests(left) : ''
  const limited = limit !== ''
  useEffect(() => {
    if (limited) announce(tooManyRequests((until - Date.now()) / 1000))
  }, [limited, until])
  // Told once, when the button starts to work.
  const waited = useRef(waits)
  useEffect(() => {
    if (waited.current && !waits) announce('Код можно отправить ещё раз.')
    waited.current = waits
  }, [waits])
  if (limited) return <Lead>{limit}</Lead>
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <Action
      label={waits ? `${resendLabel} через ${clock}` : resendLabel}
      // A screen reader would tell every second.
      accessibilityLabel={resendLabel}
      accessibilityHint={waits ? 'Можно через минуту' : undefined}
      variant="link"
      testID="resend-code"
      disabled={disabled || waits}
      onPress={onPress}
    />
  )
}
