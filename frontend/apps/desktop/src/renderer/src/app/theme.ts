type Root = { dataset: DOMStringMap; classList: { toggle(name: string, on: boolean): unknown } }
type Appearance = {
  matches: boolean
  addEventListener(type: 'change', listener: () => void): void
}

/**
 * Keeps the window in the system appearance, which Electron's nativeTheme passes to
 * prefers-color-scheme: the tokens read data-color-theme and Tailwind's dark variant the class.
 */
export function followSystemTheme(
  root: Root = document.documentElement,
  dark: Appearance = matchMedia('(prefers-color-scheme: dark)'),
) {
  const apply = () => {
    root.dataset.colorTheme = dark.matches ? 'dark' : 'light'
    root.classList.toggle('dark', dark.matches)
  }
  apply()
  dark.addEventListener('change', apply)
}
