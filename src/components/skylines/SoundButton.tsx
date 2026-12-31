import { useEffect, useRef, useState } from 'react'
import { Volume2, VolumeX } from 'lucide-react'
import { Ambience } from './ambience'

const KEY = 'skylines-sound'
const wasMuted = () => {
  try {
    return localStorage.getItem(KEY) === 'off'
  } catch {
    return false
  }
}
const remember = (on: boolean) => {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off')
  } catch {
    // Private windows may refuse storage; the choice then lasts for this visit.
  }
}

/** Plays the ambience and lets the visitor turn it off. `play` waits for the town to appear. At night, crickets take over from the birds. */
export default function SoundButton({ play, night }: { play: boolean; night: boolean }) {
  const [audible, setAudible] = useState(false)
  const sound = useRef<Ambience | null>(null)
  const muted = useRef(wasMuted())
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!play || !('AudioContext' in window)) return
    const a = new Ambience(setAudible)
    sound.current = a
    if (!muted.current) a.start()
    // Most browsers hold sound back until the first click, tap or key.
    const wake = (e: Event) => {
      if (button.current?.contains(e.target as Node)) return
      if (!muted.current && !a.audible) a.start()
    }
    const hide = () => a.setHidden(document.hidden)
    window.addEventListener('pointerup', wake)
    window.addEventListener('keydown', wake)
    document.addEventListener('visibilitychange', hide)
    return () => {
      window.removeEventListener('pointerup', wake)
      window.removeEventListener('keydown', wake)
      document.removeEventListener('visibilitychange', hide)
      a.dispose()
      sound.current = null
    }
  }, [play])

  useEffect(() => {
    if (sound.current) sound.current.night = night
  }, [play, night])

  const Icon = audible ? Volume2 : VolumeX
  return (
    <button
      ref={button}
      type="button"
      aria-label={audible ? 'Turn sound off' : 'Turn sound on'}
      className="rounded-lg bg-[#101a26]/60 p-2 text-white/90 hover:bg-[#101a26]/85"
      onClick={() => {
        if (audible) sound.current?.mute()
        else sound.current?.start()
        muted.current = audible
        remember(!audible)
      }}
    >
      <Icon size={18} />
    </button>
  )
}
