import { useState } from 'react'
import { todayLabel } from '../model/today-label'

/** The date caption and the «Сегодня» heading of the list. */
export function TodayHeading() {
  const [caption] = useState(() => todayLabel(new Date()))
  return (
    <header className="workspace-heading">
      <p className="meta-line">{caption}</p>
      <h1>Сегодня</h1>
    </header>
  )
}
