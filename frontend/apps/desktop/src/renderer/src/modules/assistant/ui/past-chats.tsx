import { useState } from 'react'
import { ChevronLeft, Trash2 } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import { Command } from '@steady/stores'
import type { Assistant, PastChat } from '@steady/stores/assistant'
import { pastDayLabel } from '@steady/task-sync/task-row'
import { useSpace } from '@/modules/space'
import { Button } from '@/shared/ui/button'
import { failureReason } from '../model/failure-reason'
import { AskDialog } from './ask-dialog'

/** «Прошлые чаты» in place of the open one: opens and deletes them. */
export const PastChats = observer(function PastChats({ assistant }: { assistant: Assistant }) {
  const { pastChats, listProblem, chat: open } = assistant
  const { today } = useSpace()
  const [asked, setAsked] = useState<PastChat | null>(null)
  const [deletion] = useState(
    () => new Command(assistant.deleteChat, { onDone: () => setAsked(null) }),
  )
  return (
    <section className="assistant-past" aria-label="Прошлые чаты">
      <header>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Вернуться к чату"
          title="Вернуться к чату"
          onClick={() => assistant.showList(false)}
        >
          <ChevronLeft />
        </Button>
        <h2>Прошлые чаты</h2>
      </header>
      {listProblem && (
        <p role="status" className="assistant-muted">
          {failureReason('Не удалось обновить список.', listProblem)}
        </p>
      )}
      {!pastChats && !listProblem && (
        <p role="status" className="assistant-muted">
          Открываю список…
        </p>
      )}
      {pastChats?.length === 0 && <p className="assistant-muted">Прошлых чатов нет</p>}
      {pastChats && pastChats.length > 0 && (
        <ul>
          {pastChats.map((chat) => (
            <li key={chat.id}>
              <button
                type="button"
                className="assistant-past-chat"
                aria-current={chat.id === open.id || undefined}
                title={chat.title}
                onClick={() => assistant.openChat(chat.id)}
              >
                <span>{chat.title}</span>
                <small>
                  {chat.id === open.id ? 'Открыт сейчас' : pastDayLabel(chat.lastMessageAt, today)}
                </small>
              </button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Удалить чат «${chat.title}»`}
                title="Удалить чат"
                onClick={() => {
                  deletion.reset()
                  setAsked(chat)
                }}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {asked && (
        <AskDialog
          title="Удалить чат?"
          text={`«${asked.title}» исчезнет на всех устройствах, вернуть его нельзя. Задачи не изменятся.`}
          verb="Удалить"
          cancel="Оставить"
          command={deletion}
          notDone="Не удалось удалить чат."
          onConfirm={() => void deletion.run(asked.id)}
          onClose={() => setAsked(null)}
        />
      )}
    </section>
  )
})
