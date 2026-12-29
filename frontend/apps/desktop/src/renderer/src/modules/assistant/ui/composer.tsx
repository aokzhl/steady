import type { ReactNode, Ref } from 'react'
import { ArrowUp, CircleAlert, Square, WifiOff, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { longestMessage, type AssistantChat, type Blocked } from '@steady/stores/assistant'
import { Button } from '@/shared/ui/button'
import { limitReason } from '../model/limit-reason'

const reasons: Record<Exclude<Blocked, 'limit'>, string> = {
  offline: 'Нет сети. Ассистент ответит, когда она появится, задачи работают как обычно.',
  unreachable: 'Ассистент пока не отвечает. Задачи работают как обычно.',
  signIn: 'Сессия завершилась. Войдите снова, чтобы продолжить разговор.',
}

type ComposerProps = {
  ref: Ref<HTMLTextAreaElement>
  chat: AssistantChat
  onSignIn: () => void
}

/** The field for a message with «Отправить» or «Остановить», and over it why nothing can be sent. */
export const Composer = observer(function Composer({ ref, chat, onSignIn }: ComposerProps) {
  const { blocked, limit, isReplying } = chat
  const { shown: seen, hide } = chat.context
  return (
    <div className="assistant-composer">
      {blocked && (
        <Reason
          isOffline={blocked === 'offline'}
          text={blocked === 'limit' ? limitReason(limit!, new Date()) : reasons[blocked]}
        >
          {blocked === 'signIn' && <SignIn onSignIn={onSignIn} />}
        </Reason>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          chat.send()
        }}
      >
        {seen && (
          <span className="assistant-seen">
            <span title={seen.name}>
              Вижу: {seen.kind === 'task' ? `задача «${seen.name}»` : seen.name}
            </span>
            <button
              type="button"
              aria-label="Не показывать Ассистенту"
              title="Не показывать Ассистенту"
              onClick={hide}
            >
              <X aria-hidden />
            </button>
          </span>
        )}
        <textarea
          ref={ref}
          rows={1}
          maxLength={longestMessage}
          aria-label="Сообщение Ассистенту"
          placeholder="Спросите или попросите…"
          value={chat.draft}
          onChange={(event) => chat.type(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            chat.send()
          }}
        />
        {isReplying ? (
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            aria-label="Остановить"
            disabled={chat.activity === 'stopping'}
            onClick={chat.stop}
          >
            <Square />
          </Button>
        ) : (
          <Button type="submit" size="icon-sm" aria-label="Отправить" disabled={!chat.canSend}>
            <ArrowUp />
          </Button>
        )}
      </form>
    </div>
  )
})

type ReasonProps = { isOffline: boolean; text: string; children: ReactNode }

const Reason = ({ isOffline, text, children }: ReasonProps) => (
  <div role="status" className="assistant-blocked">
    {isOffline ? <WifiOff aria-hidden /> : <CircleAlert aria-hidden />}
    <span>{text}</span>
    {children}
  </div>
)

type ReadOnlyBarProps = { chat: AssistantChat; onTurnOn: () => void; onSignIn: () => void }

/** In place of the field while a chat is read without the consent, and over it why the chat does not open. */
export const ReadOnlyBar = observer(function ReadOnlyBar(props: ReadOnlyBarProps) {
  const { chat, onTurnOn, onSignIn } = props
  const { blocked, turns } = chat
  return (
    <div className="assistant-composer">
      {blocked && turns.length === 0 && (
        <Reason
          isOffline={blocked === 'offline'}
          text={
            blocked === 'signIn'
              ? 'Сессия завершилась. Войдите снова, чтобы открыть чат.'
              : 'Чат откроется, когда появится связь с Ассистентом.'
          }
        >
          {blocked === 'signIn' && <SignIn onSignIn={onSignIn} />}
        </Reason>
      )}
      <div className="assistant-readonly">
        <span>Ассистент отключён. Чтобы писать, нужно ваше согласие.</span>
        <Button type="button" variant="secondary" size="sm" onClick={onTurnOn}>
          Включить…
        </Button>
      </div>
    </div>
  )
})

const SignIn = ({ onSignIn }: { onSignIn: () => void }) => (
  <Button type="button" variant="secondary" size="xs" onClick={onSignIn}>
    Войти
  </Button>
)
