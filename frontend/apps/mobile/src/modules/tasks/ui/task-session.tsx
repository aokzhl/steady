import { observer } from 'mobx-react-lite'
import { createContext, useContext, useEffect, useState, type PropsWithChildren } from 'react'
import { Action } from '@/shared/ui/action'
import { demoTaskFor } from '../model/demo-task-record'

type DemoTask = {
  time: Date
  completed: boolean
  saveFailed: boolean
  setTime: (time: Date) => Promise<boolean>
  setCompleted: (completed: boolean) => Promise<boolean>
}

const TaskContext = createContext<DemoTask | null>(null)

export const DemoTaskProvider = observer(function DemoTaskProvider({
  children,
  owner,
}: PropsWithChildren<{ owner: string }>) {
  const [record] = useState(() => demoTaskFor(owner))
  const [day] = useState(() => Date.now())
  useEffect(() => {
    void record.load()
  }, [record])
  if (!record.committed)
    return record.loadFailed ? (
      <Action label="Повторить загрузку задачи" onPress={() => void record.load()} />
    ) : null
  const time = new Date(day)
  time.setHours(0, record.committed.minutes, 0, 0)
  return (
    <TaskContext.Provider
      value={{
        time,
        completed: record.committed.completed,
        saveFailed: record.saveFailed,
        setTime: (value) => record.save({ minutes: value.getHours() * 60 + value.getMinutes() }),
        setCompleted: (completed) => record.save({ completed }),
      }}
    >
      {children}
      {record.saveFailed && (
        <Action label="Повторить сохранение задачи" onPress={() => void record.retry()} />
      )}
    </TaskContext.Provider>
  )
})

export function useDemoTask() {
  const task = useContext(TaskContext)
  if (!task) throw new Error('DemoTaskProvider is required')
  return task
}
