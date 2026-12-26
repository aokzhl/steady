import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, Hash, Plus, Search, Tag, X } from 'lucide-react'
import { observer } from 'mobx-react-lite'
import type { LabelsStore } from '@steady/stores'
import { hasLabel, labelChoices, labelNameProblem } from '@steady/task-sync/label'
import type { TaskLabel } from '@/shared/api'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'

type LabelPickerProps = {
  heading?: string
  /** The labels of the task. */
  value: readonly TaskLabel[]
  /** The ones of the space to choose from, and to create one more. */
  labels: LabelsStore
  /** Gives the task a label or takes it away. */
  onChange: (label: TaskLabel, given: boolean) => void
  /** The user opened the choice, where they may type a name, or closed it. */
  onOpenChange?: (open: boolean) => void
  disabled?: boolean
}

/**
 * «Метки» of the details and the new task: the given ones, each with ×, and «＋ Метка», which opens
 * the choice of others with a field to find or create them.
 */
export const LabelPicker = observer(function LabelPicker({
  heading = 'Метки',
  value,
  labels,
  onChange,
  onOpenChange,
  disabled = false,
}: LabelPickerProps) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const add = useRef<HTMLButtonElement>(null)
  return (
    <section aria-labelledby={id} className="detail-section">
      <div className="note-heading">
        <h3 id={id}>{heading}</h3>
      </div>
      <div className="label-chips">
        {value.map((label) => (
          <span key={label.id} className="label-chip">
            <Hash aria-hidden />
            <span title={label.name}>{label.name}</span>
            <button
              type="button"
              aria-label={'Убрать метку ' + label.name}
              disabled={disabled}
              onClick={() => {
                onChange(label, false)
                add.current?.focus()
              }}
            >
              <X aria-hidden />
            </button>
          </span>
        ))}
        <Popover
          open={open}
          onOpenChange={(next) => {
            onOpenChange?.(next)
            setOpen(next)
          }}
        >
          <PopoverTrigger asChild>
            <Button
              ref={add}
              type="button"
              variant="ghost"
              size="xs"
              className="text-muted-foreground"
              disabled={disabled}
            >
              <Plus /> Метка
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="label-choice w-60 p-0" aria-label="Выбор меток">
            <LabelChoice value={value} labels={labels} onChange={onChange} />
          </PopoverContent>
        </Popover>
      </div>
    </section>
  )
})

type LabelChoiceProps = {
  value: readonly TaskLabel[]
  labels: LabelPickerProps['labels']
  onChange: LabelPickerProps['onChange']
}

/**
 * The field and the labels it finds. The focus stays in the field: the arrows move over the options
 * and Enter takes one, as in any combobox.
 */
const LabelChoice = observer(function LabelChoice({ value, labels, onChange }: LabelChoiceProps) {
  const id = useId()
  /** The typed text with the number of the option Enter takes. */
  const [{ typed, active }, setField] = useState({ typed: '', active: 0 })
  const setActive = (active: number) => setField((field) => ({ ...field, active }))
  const list = useRef<HTMLDivElement>(null)
  const { matches, create } = labelChoices(labels.offered, typed)
  /** The last label being created, or the one that could not be; null without one. */
  const [creation, setCreation] = useState<{ name: string; failed: boolean } | null>(null)
  async function createLabel(name: string) {
    const own = { name, failed: false }
    setCreation(own)
    const label = await labels.create(name).catch(() => null)
    setCreation((last) => (last !== own ? last : label ? null : { name, failed: true }))
    if (!label) return
    onChange(label, true)
    // The user may be typing the next name already.
    setField((field) => (field.typed === typed ? { typed: '', active: 0 } : field))
  }
  const options = [
    ...matches.map((label) => ({
      key: label.id,
      label,
      take: () => onChange(label, !hasLabel(value, label.id)),
    })),
    ...(create === null
      ? []
      : [
          {
            key: 'create',
            label: null,
            // Enter again while it is being created must not create it twice.
            take: () => {
              if (creation?.name === create && !creation.failed) return
              void createLabel(create)
            },
          },
        ]),
  ]
  const chosen = Math.min(active, options.length - 1)
  useEffect(() => {
    list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' })
  }, [chosen])
  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step === undefined && event.key !== 'Enter') return
    // Enter must not send the form of a new task.
    event.preventDefault()
    if (options.length === 0) return
    if (step === undefined) options[chosen]!.take()
    else setActive((chosen + step + options.length) % options.length)
  }
  const problem = typed.trim() === '' ? null : labelNameProblem(typed, labels.offered)
  return (
    <>
      <div className="label-search">
        <Search aria-hidden />
        <input
          role="combobox"
          aria-label="Найти или создать метку"
          placeholder="Найти или создать метку"
          aria-expanded={options.length > 0}
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={options.length > 0 ? `${id}-${chosen}` : undefined}
          autoComplete="off"
          value={typed}
          onChange={(event) => {
            setField({ typed: event.target.value, active: 0 })
            // A failure still has to be told, of a label that is being created too.
            if (creation?.failed) setCreation(null)
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div
        ref={list}
        id={id}
        role="listbox"
        aria-label="Метки"
        aria-multiselectable
        className="label-options"
      >
        {options.map(({ key, label, take }, index) => (
          <div
            key={key}
            id={`${id}-${index}`}
            role="option"
            aria-selected={label !== null && hasLabel(value, label.id)}
            data-active={index === chosen || undefined}
            // The focus stays in the field.
            onPointerDown={(event) => event.preventDefault()}
            onPointerMove={() => setActive(index)}
            onClick={take}
          >
            {label === null ? <Plus aria-hidden /> : <Tag aria-hidden />}
            <span className="truncate">{label === null ? `Создать «${create}»` : label.name}</span>
            {label !== null && hasLabel(value, label.id) && <Check aria-hidden />}
          </div>
        ))}
      </div>
      {(options.length === 0 || creation?.failed) && (
        <p role="status" className="label-hint" data-failed={creation?.failed || undefined}>
          {creation?.failed
            ? `Не удалось создать метку «${creation.name}». Повторите попытку.`
            : (problem ?? 'Меток пока нет. Введите название, чтобы создать первую.')}
        </p>
      )}
    </>
  )
})
