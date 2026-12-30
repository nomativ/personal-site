import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import SkylinesPage from './components/skylines/SkylinesPage.tsx'
import { SpeedInsights } from "@vercel/speed-insights/react"

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {window.location.pathname.replace(/\/$/, '') === '/skylines' ? <SkylinesPage /> : <App />}
    <SpeedInsights />
  </StrictMode>,
)
