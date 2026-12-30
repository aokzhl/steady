import { createContext, use, useState, type PropsWithChildren } from 'react'
import { SettingsPlace } from '../model/settings-place'

const SettingsContext = createContext<SettingsPlace | null>(null)

/** Which page of «Настройки» is open: whoever reads it is an `observer`. */
export function useSettingsPlace() {
  const settings = use(SettingsContext)
  if (settings === null) throw new Error('The settings are opened outside SettingsProvider')
  return settings
}

/** Mounted anew for another owner, who begins at a module. */
export const SettingsProvider = ({ children }: PropsWithChildren) => {
  const [settings] = useState(() => new SettingsPlace())
  return <SettingsContext value={settings}>{children}</SettingsContext>
}
