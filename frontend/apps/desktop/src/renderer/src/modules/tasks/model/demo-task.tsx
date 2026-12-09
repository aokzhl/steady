import { createContext, useContext, useState, type PropsWithChildren } from 'react'

type DemoTask = {
  time: string
  completed: boolean
  setTime: (value: string) => void
  setCompleted: (value: boolean) => void
}

const TaskContext = createContext<DemoTask | null>(null)

export function DemoTaskProvider({ children }: PropsWithChildren) {
  const [time, setTime] = useState('09:00')
  const [completed, setCompleted] = useState(false)
  return (
    <TaskContext.Provider value={{ time, completed, setTime, setCompleted }}>
      {children}
    </TaskContext.Provider>
  )
}

export function useDemoTask() {
  const task = useContext(TaskContext)
  if (!task) throw new Error('DemoTaskProvider is required')
  return task
}
