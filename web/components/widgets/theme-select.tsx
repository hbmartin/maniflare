import { useId } from 'react'

import { Select } from 'web/components/widgets/select'
import { useTheme } from 'web/hooks/use-theme'

export function ThemeSelect() {
  const id = useId()
  const { theme, setTheme } = useTheme()

  return (
    <div className="text-ink-700 flex items-center justify-between gap-3 text-sm">
      <label htmlFor={id}>Theme</label>
      <Select
        id={id}
        className="!h-9"
        value={theme}
        onChange={(event) =>
          setTheme(event.currentTarget.value as typeof theme)
        }
      >
        <option value="auto">Auto</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </Select>
    </div>
  )
}
