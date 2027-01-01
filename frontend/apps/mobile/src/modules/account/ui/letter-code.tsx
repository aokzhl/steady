import { tooManyRequests } from '@steady/stores'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { announce } from '@/shared/lib/announcement'
import { Action } from '@/shared/ui/action'
import { Lead, Strong, type AccountForm } from './account-fields'

/** Where the code is to be found: in the letter sso has just `sent`, or in an earlier one. */
export const CodeNote = ({
  email,
  sent,
  before,
  after,
}: {
  email: string
  /** Or how many letters there were: each is told. */
  sent: boolean | number
  before?: ReactNode
  after?: ReactNode
}) => {
  useEffect(() => {
    if (sent) announce(`Код из 6 цифр отправлен на ${email}.`)
  }, [sent, email])
  return (
    <Lead>
      {before}
      {sent ? 'Код из 6 цифр отправлен на ' : 'Введите последний код, отправленный на '}
      <Strong>{email}</Strong>.{after}
    </Lead>
  )
}

/**
 * «Отправить код ещё раз» of a step: each code is typed into a field of its own, which starts empty and takes the
 * focus. `send` tells whether sso has sent a letter; without one what is typed stays.
 */
export function useNewCode(form: AccountForm, send: () => Promise<boolean>) {
  const [codes, startCode] = useState(0)
  function renew() {
    form.resetField('code')
    startCode((count) => count + 1)
  }
  return {
    /** Of the field; `Resend` beside it has a number for one. */
    key: 'code ' + codes,
    renew,
    async resend() {
      if (await send()) renew()
    },
  }
}

const resendLabel = 'Отправить код ещё раз'

/** «Отправить код ещё раз», once sso would send one. `key` it by `until`. */
export const Resend = ({
  until,
  disabled,
  onPress,
}: {
  until: number
  disabled: boolean
  onPress: () => void
}) => {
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
