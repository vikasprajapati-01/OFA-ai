import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ClerkProvider } from '@clerk/react'
import { ThemeProvider } from './context/ThemeContext.jsx'
import { useTheme } from './context/theme'
import App from './App.jsx'
import './index.css'

const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY
const light = {colorPrimary:'#086952', colorBackground:'#ffffff', colorForeground:'#182a25'}
const dark = {colorPrimary:'#8cdec0', colorBackground:'#1a2824', colorForeground:'#f2f6f3',
  colorPrimaryForeground:'#10362b', colorInput:'#111c19', colorInputForeground:'#f2f6f3',
  colorMutedForeground:'#b6c4bd', colorNeutral:'#ffffff'}

export function Account() {
  const {theme} = useTheme()
  if (!key && import.meta.env.PROD) return <p role="alert">Account access is not configured.</p>
  return <ClerkProvider publishableKey={key} signInFallbackRedirectUrl="/ai" signUpFallbackRedirectUrl="/ai"
    afterSignOutUrl="/" appearance={{variables:theme==='dark' ? dark : light}}>
    <BrowserRouter><App/></BrowserRouter>
  </ClerkProvider>
}

createRoot(document.getElementById('root')).render(
  <StrictMode><ThemeProvider><Account/></ThemeProvider></StrictMode>
)
