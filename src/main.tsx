import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import SkylinesDemo from './components/skylines/SkylinesDemo.tsx'
import { SpeedInsights } from "@vercel/speed-insights/react"

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Preview only: open /?skylines to see the demo until it has a home on the site. */}
    {new URLSearchParams(window.location.search).has('skylines') ? (
      <main className="mx-auto max-w-5xl p-6"><SkylinesDemo /></main>
    ) : (
      <App />
    )}
    <SpeedInsights />
  </StrictMode>,
)
