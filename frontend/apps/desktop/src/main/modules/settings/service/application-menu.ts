import type { MenuItemConstructorOptions } from 'electron'

/** The menu of the app as Electron makes it, with «Настройки…» at its usual place under «Steady». */
export function applicationMenu(openSettings: () => void): MenuItemConstructorOptions[] {
  const separator = { type: 'separator' } as const
  return [
    {
      role: 'appMenu',
      submenu: [
        { role: 'about' },
        separator,
        {
          id: 'settings',
          label: 'Настройки…',
          accelerator: 'CommandOrControl+,',
          click: openSettings,
        },
        separator,
        { role: 'services' },
        separator,
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        separator,
        { role: 'quit' },
      ],
    },
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
  ]
}
