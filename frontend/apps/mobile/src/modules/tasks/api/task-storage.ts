import AsyncStorage from '@react-native-async-storage/async-storage'
import { z } from 'zod'

const taskState = z.object({ minutes: z.int().min(0).max(1439), completed: z.boolean() })
export type TaskState = z.infer<typeof taskState>

export async function readTask(owner: string) {
  const raw = await AsyncStorage.getItem('steady.today.demo.' + owner)
  return raw === null ? null : taskState.parse(JSON.parse(raw))
}

export function writeTask(owner: string, value: TaskState) {
  return AsyncStorage.setItem('steady.today.demo.' + owner, JSON.stringify(value))
}
