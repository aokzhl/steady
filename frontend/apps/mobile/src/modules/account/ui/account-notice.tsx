import { observer } from 'mobx-react-lite'
import { useEffect, useState } from 'react'
import { NoticeStore } from '@/shared/lib/notice-store'
import { NoticeBar } from '@/shared/ui/notice'
import { accountStore as store } from '../model/account-store'

/** Tells in the account the device has just entered what came of its Google, once nothing else `waits` to be asked. */
export const AccountNotice = observer(function AccountNotice({ waits }: { waits: boolean }) {
  const [shown] = useState(() => new NoticeStore())
  useEffect(() => shown.start(), [shown])
  const due = waits ? null : store.notice
  useEffect(() => {
    if (due === null) return
    store.noticeTold()
    shown.show({ label: due, undo: null })
  }, [due, shown])
  return <NoticeBar notice={shown} />
})
