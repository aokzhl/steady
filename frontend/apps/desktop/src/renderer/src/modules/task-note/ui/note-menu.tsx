import { useEffect, useRef, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { PluginKey } from '@tiptap/pm/state'
import { useEditorState } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import {
  Bold,
  Check,
  ExternalLink,
  Highlighter,
  Link,
  List,
  ListOrdered,
  Unlink,
  type LucideIcon,
} from 'lucide-react'
import { noteLink } from '@steady/task-sync/task-note'
import { openLink } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { removeLink, setLink } from '../model/note-format'

const menuKey = new PluginKey('noteMenu')

/** The formats in the order of the design; the editor takes the same keys itself. */
const formats = [
  { name: 'bold', label: 'Жирный', keys: '⌘B', icon: Bold },
  { name: 'highlight', label: 'Выделение', keys: '⌘⇧H', icon: Highlighter },
  { name: 'link', label: 'Ссылка', keys: '⌘⇧K', icon: Link },
  { name: 'bulletList', label: 'Маркированный список', keys: '⌘⇧8', icon: List },
  { name: 'orderedList', label: 'Нумерованный список', keys: '⌘⇧7', icon: ListOrdered },
] as const satisfies { name: string; label: string; keys: string; icon: LucideIcon }[]

type NoteMenuProps = {
  editor: Editor
  /** Whether the address of a link is being typed, which ⌘⇧K asks for too. */
  linking: boolean
  setLinking: (linking: boolean) => void
}

/** The menu at the selected text of a note, or the address of a link in its place. */
export const NoteMenu = ({ editor, linking, setLinking }: NoteMenuProps) => {
  const active = useEditorState({
    editor,
    selector: () => formats.filter(({ name }) => editor.isActive(name)).map(({ name }) => name),
  })
  const isLinking = useRef(linking)
  useEffect(() => {
    isLinking.current = linking
    if (!linking) return
    // Also at the caret alone, where there is no menu.
    editor.view.dispatch(editor.state.tr.setMeta(menuKey, 'show'))
    editor.view.dispatch(editor.state.tr.setMeta(menuKey, 'updatePosition'))
  }, [linking, editor])
  function press(name: (typeof formats)[number]['name']) {
    const chain = editor.chain().focus()
    if (name === 'bold') chain.toggleBold().run()
    if (name === 'highlight') chain.toggleHighlight().run()
    if (name === 'bulletList') chain.toggleBulletList().run()
    if (name === 'orderedList') chain.toggleOrderedList().run()
    if (name === 'link') setLinking(true)
  }
  return (
    <BubbleMenu
      editor={editor}
      pluginKey={menuKey}
      updateDelay={0}
      shouldShow={({ view, element, from, to }) =>
        editor.isEditable &&
        (view.hasFocus() || element.contains(document.activeElement)) &&
        (isLinking.current || from !== to)
      }
      options={{
        placement: 'bottom',
        offset: 6,
        flip: true,
        shift: { padding: 12 },
        onHide: () => setLinking(false),
      }}
      className="note-menu"
    >
      {linking ? (
        <LinkField editor={editor} close={() => setLinking(false)} />
      ) : (
        <div role="toolbar" aria-label="Форматирование">
          {formats.map(({ name, label, keys, icon: Icon }) => (
            <Tooltip key={name}>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={label}
                  aria-pressed={active.includes(name)}
                  // The text stays selected under the menu.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => press(name)}
                >
                  <Icon />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>
                {label} <kbd className="ml-1 opacity-70">{keys}</kbd>
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
      )}
    </BubbleMenu>
  )
}

/**
 * The address of the link in the selection or at the caret. Enter keeps it and Escape leaves it as
 * it was. Not a form: the editor may be inside «Новая задача», which Enter must not submit.
 */
const LinkField = ({ editor, close }: { editor: Editor; close: () => void }) => {
  const [linked] = useState(() => (editor.getAttributes('link').href as string | undefined) ?? '')
  const [address, setAddress] = useState(linked)
  const [refused, setRefused] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => field.current?.focus(), [])
  function apply() {
    if (address.trim() === '') {
      if (linked) removeLink(editor)
      else editor.commands.focus()
      return close()
    }
    const href = noteLink(address)
    if (href === null) return setRefused(true)
    setLink(editor, href, address.trim())
    close()
  }
  return (
    <div className="note-link">
      <input
        ref={field}
        type="text"
        inputMode="url"
        aria-label="Адрес ссылки"
        aria-invalid={refused || undefined}
        placeholder="https://"
        autoComplete="off"
        spellCheck={false}
        value={address}
        onChange={(event) => {
          setAddress(event.target.value)
          setRefused(false)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            apply()
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            // The text stays selected.
            event.stopPropagation()
            close()
            editor.commands.focus()
          }
        }}
      />
      <Button type="button" variant="ghost" size="icon-xs" aria-label="Применить" onClick={apply}>
        <Check />
      </Button>
      {linked && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Открыть ссылку"
            onClick={() => void openLink(linked)}
          >
            <ExternalLink />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Убрать ссылку"
            onClick={() => {
              removeLink(editor)
              close()
            }}
          >
            <Unlink />
          </Button>
        </>
      )}
      {refused && <p role="alert">Введите адрес сайта или почты.</p>}
    </div>
  )
}
