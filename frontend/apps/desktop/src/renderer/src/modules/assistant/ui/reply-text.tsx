import { useState } from 'react'
import type { NoteSpan } from '@steady/task-sync/task-note'
import { openLink } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { replyBlocks } from '../model/reply-blocks'

/** The formatted text of a reply. */
export const ReplyText = ({ text }: { text: string }) => (
  <div className="assistant-text">
    {replyBlocks(text).map((block, index) => {
      if (block.kind === 'text')
        return (
          <p key={index}>
            {block.lines.map((spans, at) => (
              <span key={at} className="block">
                <Spans spans={spans} />
              </span>
            ))}
          </p>
        )
      const items = block.lines.map((spans, at) => (
        <li key={at}>
          <Spans spans={spans} />
        </li>
      ))
      return block.kind === 'bullet' ? (
        <ul key={index}>{items}</ul>
      ) : (
        <ol key={index} start={block.start}>
          {items}
        </ol>
      )
    })}
  </div>
)

const Spans = ({ spans }: { spans: NoteSpan[] }) =>
  spans.map(({ text, bold, highlight, link }, index) => {
    const shown = link ? <ReplyLink key={index} text={text} address={link} /> : text
    const marked = highlight ? <mark key={index}>{shown}</mark> : shown
    return bold ? <b key={index}>{marked}</b> : marked
  })

/** The address as the browser goes to it: letters of other alphabets that look like Latin ones show. */
function fullAddress(address: string) {
  try {
    return new URL(address).href
  } catch {
    return address
  }
}

/**
 * A link of a reply. The words of it may say anything, also what a stranger has put into a note, so the full
 * address shows first, and only «Открыть» goes there.
 */
const ReplyLink = ({ text, address }: { text: string; address: string }) => {
  const [isOpen, setOpen] = useState(false)
  const full = fullAddress(address)
  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <PopoverTrigger className="assistant-link" title={full}>
        {text}
      </PopoverTrigger>
      <PopoverContent align="start" className="assistant-address" aria-label="Адрес ссылки">
        <p>{full}</p>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            setOpen(false)
            void openLink(full)
          }}
        >
          Открыть
        </Button>
      </PopoverContent>
    </Popover>
  )
}
