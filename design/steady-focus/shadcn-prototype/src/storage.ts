import { useEffect, useState } from "react";

const prefix = "steady-shadcn-a-v1:";

export function readPreviewStorage<T>(key: string, initial: T): T {
  try {
    const value = localStorage.getItem(prefix + key);
    return value === null ? initial : JSON.parse(value) as T;
  } catch {
    return initial;
  }
}

export function writePreviewStorage<T>(key: string, value: T) {
  try { localStorage.setItem(prefix + key, JSON.stringify(value)); } catch { /* Storage is optional in the file preview. */ }
}

export function useStoredState<T>(key: string, initial: T) {
  const [state, setState] = useState<T>(() => readPreviewStorage(key, initial));
  useEffect(() => writePreviewStorage(key, state), [state, key]);
  return [state, setState] as const;
}
