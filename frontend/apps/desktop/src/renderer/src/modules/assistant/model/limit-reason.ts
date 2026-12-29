import type { Limit } from '@steady/stores/assistant'

const day = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long' })
const time = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' })

/** Why the Assistant does not answer and when it does again, by the clock of this Mac. */
export function limitReason({ of, until }: Limit, now: Date) {
  const end = new Date(until)
  const isOn = (after: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + after).toDateString() ===
    end.toDateString()
  const date = isOn(0) ? 'сегодня' : isOn(1) ? 'завтра' : day.format(end)
  const isMidnight = end.getHours() === 0 && end.getMinutes() === 0
  const when = isMidnight ? date : `${date} в ${time.format(end)}`
  const what = of === 'day' ? 'Дневной' : 'Месячный'
  return `${what} лимит исчерпан. Ассистент снова ответит ${when}.`
}
