import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CircleAlert, Ellipsis, Hash, Pencil, Plus, Trash2 } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { Label } from '@steady/stores'
import { labelDeliveryNote } from '@steady/task-sync/label'
import { useLabels } from '@/modules/space'
import { Button } from '@/shared/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/shared/ui/dropdown-menu'
import { LostName, NameField, useTypedName } from '@/shared/ui/name-field'

type LabelsSectionProps = {
  /** The label whose list is open; null for another list. */
  current: string | null
  /** What marks it for assistive technologies: `page` while it is on screen, not the calendar. */
  mark: 'page' | 'true'
  onOpen: (label: string) => void
  /** Deletes a label; true once it is gone. */
  onDelete: (label: Label) => Promise<boolean>
  /**
   * What tells about the deletion, next to «＋», which has the focus then: so the keyboard reaches
   * its «Отменить» at once. `focus` gives the focus back to «＋».
   */
  notice: (focus: () => void) => ReactNode
}

/** «Метки» of the sidebar: every label with its menu, and «＋» with the field for a new one. */
export const LabelsSection = observer(function LabelsSection({
  current,
  mark,
  onOpen,
  onDelete,
  notice,
}: LabelsSectionProps) {
  const id = useId()
  const labels = useLabels()
  const { all, names } = labels
  const { edit, lost } = useTypedName(names)
  const section = useRef<HTMLElement>(null)
  /** What takes the focus once it shows: a label by its id, or «＋». */
  const [focus, setFocus] = useState<string | null>(null)
  // What had the focus went away with the change.
  useLayoutEffect(() => {
    if (focus === null) return
    const target = section.current?.querySelector<HTMLElement>(`[data-focus="${focus}"]`)
    if (!target) return
    target.focus()
    setFocus(null)
  }, [focus, all, edit])
  const field = (renamed: string) =>
    edit?.id === renamed && (
      <NameField
        key={renamed}
        edit={edit}
        names={names}
        label="Название метки"
        className="side-edit side-label-edit"
        onClosed={() => setFocus(renamed)}
      >
        <Hash aria-hidden />
      </NameField>
    )
  return (
    <section ref={section} aria-labelledby={id} className="side-group">
      <div className="side-heading">
        <h2 id={id}>Метки</h2>
        {edit !== null && edit.id === null ? (
          <NameField
            edit={edit}
            names={names}
            label="Название новой метки"
            placeholder="Название"
            className="side-heading-edit"
            // The name may be of a label that is there already: it is shown instead of a new one.
            onClosed={() => setFocus(labels.takeNamed() ?? 'add')}
          />
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="side-add"
            aria-label="Новая метка"
            title="Новая метка"
            data-focus="add"
            onClick={() => {
              labels.takeNamed()
              void names.start(null, 'sidebar')
            }}
          >
            <Plus />
          </Button>
        )}
      </div>
      {notice(() => setFocus('add'))}
      {lost && <LostName lost={lost} onDismiss={names.dismissLost} />}
      {(all ?? []).map(
        (label) =>
          field(label.id) || (
            <LabelRow
              key={label.id}
              label={label}
              current={label.id === current ? mark : undefined}
              onOpen={() => onOpen(label.id)}
              onRename={() =>
                void names.start(
                  { id: label.id, name: label.name, revision: label.revisions.name },
                  'sidebar',
                )
              }
              onDelete={async () => {
                setFocus((await onDelete(label)) ? 'add' : label.id)
              }}
            />
          ),
      )}
    </section>
  )
})

type LabelRowProps = {
  label: Label
  current: LabelsSectionProps['mark'] | undefined
  onOpen: () => void
  onRename: () => void
  onDelete: () => void
}

/** A label with its menu, which a right click opens too. */
const LabelRow = observer(function LabelRow({
  label,
  current,
  onOpen,
  onRename,
  onDelete,
}: LabelRowProps) {
  const id = useId()
  const [menu, setMenu] = useState(false)
  /**
   * What was chosen, done once the menu is closed: both take the focus elsewhere, so the menu must not
   * give it back to its button after them.
   */
  const chosen = useRef<(() => void) | null>(null)
  const note = labelDeliveryNote(label.delivery)
  return (
    <div
      className="side-row"
      onContextMenu={(event) => {
        event.preventDefault()
        setMenu(true)
      }}
    >
      <button
        type="button"
        className="side-link"
        aria-current={current}
        aria-label={label.name}
        aria-describedby={note ? id : undefined}
        data-focus={label.id}
        title={label.name}
        onClick={onOpen}
      >
        <Hash aria-hidden />
        <span>{label.name}</span>
        {note && (
          <span id={id} role="img" aria-label={note} title={note} className="side-problem">
            <CircleAlert aria-hidden />
          </span>
        )}
      </button>
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="side-more"
            aria-label={'Меню метки ' + label.name}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="min-w-44"
          onCloseAutoFocus={(event) => {
            const act = chosen.current
            if (!act) return
            event.preventDefault()
            chosen.current = null
            act()
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              chosen.current = onRename
            }}
          >
            <Pencil aria-hidden /> Переименовать
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => {
              chosen.current = onDelete
            }}
          >
            <Trash2 aria-hidden className="text-destructive" /> Удалить
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
})
