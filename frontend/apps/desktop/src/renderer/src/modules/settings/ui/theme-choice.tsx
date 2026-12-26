import { useEffect, useState } from 'react'
import { chooseTheme, readTheme, type Theme } from '@/shared/api'
import { Segments } from '@/shared/ui/segments'

const options: readonly { value: Theme; name: string }[] = [
  { value: 'light', name: 'Светлая' },
  { value: 'dark', name: 'Тёмная' },
  { value: 'system', name: 'Как в системе' },
]

/** The theme of this Mac: a choice shows and stays at once, without «Сохранить». */
export const ThemeChoice = () => {
  const [theme, setTheme] = useState<Theme | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    void readTheme().then(setTheme, () => {})
  }, [])
  async function choose(next: Theme) {
    setTheme(next)
    setFailed(false)
    try {
      await chooseTheme(next)
    } catch {
      setFailed(true)
      setTheme(await readTheme().catch(() => theme))
    }
  }
  return (
    <div className="settings-theme">
      <Segments
        label="Тема"
        options={options}
        value={theme ?? ''}
        onChange={(next) => void choose(next)}
      />
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          Не удалось сохранить тему. Повторите попытку.
        </p>
      )}
    </div>
  )
}
