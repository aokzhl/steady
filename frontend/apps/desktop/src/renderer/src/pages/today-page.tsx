import { Link } from '@tanstack/react-router'
import { observer } from 'mobx-react-lite'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { AccountMenu, currentAccount } from '@/modules/account'
import { TodayTasks } from '@/modules/tasks'

export const TodayPage = observer(function TodayPage() {
  const { state } = currentAccount
  const scope = state.kind === 'checking' ? null : state.scope
  return (
    <div className="today-window flex min-h-screen">
      <nav
        aria-label="Разделы"
        className="today-nav flex shrink-0 items-start justify-center gap-3 bg-[var(--rail)]"
      >
        <Link
          to="/"
          title="К сервисам Steady"
          aria-label="К сервисам Steady"
          className="h-fit rounded-lg bg-primary px-2 py-1 font-semibold text-primary-foreground"
        >
          S
        </Link>
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="ghost" className="today-lists-trigger">
              Списки
            </Button>
          </DialogTrigger>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle className="text-heading font-semibold">Списки задач</DialogTitle>
            <DialogClose asChild>
              <Button variant="secondary">Сегодня</Button>
            </DialogClose>
          </DialogContent>
        </Dialog>
      </nav>
      <aside className="today-lists w-44 shrink-0 border-r bg-[var(--side)] p-4">
        <h2 className="mb-5 text-heading font-semibold">Задачи</h2>
        <div aria-current="page" className="rounded-md bg-[var(--active)] px-3 py-2">
          Сегодня
        </div>
      </aside>
      <TodayTasks
        scope={scope}
        accountTasks={currentAccount.hasAccountTasks}
        accountMenu={<AccountMenu />}
      />
    </div>
  )
})
