import { useState } from 'react'
import { Button } from '@steady/ui-dom/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@steady/ui-dom/dialog'
import { Input } from '@steady/ui-dom/input'

export function Catalog() {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [saved, setSaved] = useState('')
  const [invalid, setInvalid] = useState(false)

  return (
    <main className="mx-auto grid max-w-lg gap-6 px-5 py-12">
      <a href="/" className="text-sm text-primary underline">
        К сервисам
      </a>
      <h1 className="text-screen font-semibold">Каталог компонентов</h1>
      <section className="grid justify-items-start gap-4 rounded-xl border bg-card p-5">
        <h2 className="text-lg font-medium">Диалог с полем ввода</h2>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (next) {
              setName(saved)
              setInvalid(false)
            }
            setOpen(next)
          }}
        >
          <DialogTrigger asChild>
            <Button>Открыть диалог</Button>
          </DialogTrigger>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle className="text-heading font-semibold">Пример формы</DialogTitle>
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                if (!name.trim()) {
                  setInvalid(true)
                  return
                }
                setSaved(name.trim())
                setOpen(false)
              }}
            >
              <label htmlFor="example-name">Название</label>
              <Input
                id="example-name"
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  setInvalid(false)
                }}
                aria-invalid={invalid}
                aria-describedby={invalid ? 'name-error' : undefined}
              />
              {invalid && (
                <p id="name-error" role="alert" className="text-destructive">
                  Введите название
                </p>
              )}
              <div className="mt-2 flex justify-end gap-2">
                <DialogClose asChild>
                  <Button type="button" variant="outline">
                    Отмена
                  </Button>
                </DialogClose>
                <Button type="submit">Сохранить</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
        <output className="min-w-0 max-w-full wrap-anywhere" aria-live="polite">
          {saved}
        </output>
      </section>
    </main>
  )
}
