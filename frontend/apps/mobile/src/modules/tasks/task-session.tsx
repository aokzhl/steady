import { createContext, useContext, useState, type PropsWithChildren } from 'react'

type DemoTask = {
  time: Date
  completed: boolean
  setTime: (time: Date) => void
  setCompleted: (completed: boolean) => void
}

const TaskContext = createContext<DemoTask | null>(null)

export function DemoTaskProvider({ children }: PropsWithChildren) {
  const [time, setTime] = useState(() => {
    const day = new Date()
    day.setHours(9, 0, 0, 0)
    return day
  })
  const [completed, setCompleted] = useState(false)
  return (
    <TaskContext.Provider value={{ time, setTime, completed, setCompleted }}>
      {children}
    </TaskContext.Provider>
  )
}

export function useDemoTask() {
  const task = useContext(TaskContext)
  if (!task) throw new Error('DemoTaskProvider is required')
  return task
}
