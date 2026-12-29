import { useState } from 'react'
import { ShieldCheck, Sparkles } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Assistant } from '@steady/stores/assistant'
import { Button } from '@/shared/ui/button'
import { failureReason } from '../model/failure-reason'

type ConsentProps = {
  assistant: Assistant
  /** «Не сейчас». */
  onLater: () => void
  onSignIn: () => void
}

/** What is sent and to whom, in the words of the service, in place of the chat until the person agrees. */
export const Consent = observer(function Consent({ assistant, onLater, onSignIn }: ConsentProps) {
  const { consent, problem } = assistant
  const [isRunning, setRunning] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  async function allow() {
    if (isRunning) return
    setRunning(true)
    setRefusal(null)
    const failure = await assistant.allow()
    setRunning(false)
    if (failure === 'conflict') setRefusal('Текст изменился. Прочитайте его ещё раз.')
    else if (failure) setRefusal(failureReason('Не удалось сохранить согласие.', failure))
  }
  if (!consent)
    return (
      <div className="assistant-consent">
        <p role="status" className={problem ? 'assistant-muted' : 'assistant-working'}>
          {!problem && <Sparkles aria-hidden />}
          {problem
            ? failureReason('Не удалось открыть Ассистента.', problem)
            : 'Открываю Ассистента…'}
        </p>
        {problem === 'signIn' && (
          <Button type="button" variant="secondary" size="sm" onClick={onSignIn}>
            Войти
          </Button>
        )}
      </div>
    )
  return (
    <section className="assistant-consent" aria-label="Согласие">
      <ShieldCheck aria-hidden />
      <h2>Ассистенту нужны ваши задачи</h2>
      <p>{consent.purpose}</p>
      <dl>
        <dt>Что отправляется</dt>
        <dd>{consent.sent}</dd>
        <dt>Кому</dt>
        <dd>{consent.recipientsNote}</dd>
        <dt>Что он меняет</dt>
        <dd>{consent.changes}</dd>
      </dl>
      {refusal && (
        <p role="alert" className="text-destructive">
          {refusal}
        </p>
      )}
      <div>
        <Button type="button" aria-disabled={isRunning || undefined} onClick={() => void allow()}>
          Разрешить
        </Button>
        <Button type="button" variant="ghost" onClick={onLater}>
          Не сейчас
        </Button>
      </div>
      <small>Отключить можно в настройках в любой момент</small>
    </section>
  )
})
