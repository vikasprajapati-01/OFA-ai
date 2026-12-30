import { useEffect, useState } from 'react'
import { ThemeContext } from './theme'

export function ThemeProvider({children}) {
  const [theme, setTheme] = useState(() => localStorage.getItem('ofa-theme') || localStorage.getItem('unomate-theme') || 'light')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('ofa-theme', theme)
  }, [theme])
  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark')
  return <ThemeContext.Provider value={{ theme, toggleTheme }}>{children}</ThemeContext.Provider>
}
