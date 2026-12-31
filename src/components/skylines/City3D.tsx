import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { CityScene, SceneState } from './scene/CityScene'

interface Props extends SceneState {
  /** Pixels the chat covers on the right (wide screens) and at the bottom (phones). */
  inset: number
  insetBottom: number
  night: boolean
  /** Called once the town is on screen, or the fallback is. */
  onReady: () => void
  /** Shown instead when the browser can't do 3D. */
  fallback: ReactNode
}

// Three.js loads only when this mounts, so the home page never pays for it.
export default function City3D({ inset, insetBottom, night, onReady, fallback, city, plan, leftOut, remove, scan }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<CityScene | null>(null)
  const state = useRef<SceneState>({ city, plan, leftOut, remove, scan })
  const insetRef = useRef([inset, insetBottom] as const)
  const nightRef = useRef(night)
  const readyRef = useRef(onReady)
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')

  const swap = useRef<(() => void) | null>(null)
  const area = useRef(city.area)

  useEffect(() => {
    state.current = { city, plan, leftOut, remove, scan }
    if (city.area === area.current) scene.current?.setState(state.current)
    else swap.current?.()
    area.current = city.area
  }, [city, plan, leftOut, remove, scan])

  useEffect(() => {
    insetRef.current = [inset, insetBottom]
    scene.current?.resize(inset, insetBottom)
  }, [inset, insetBottom])

  useEffect(() => {
    nightRef.current = night
    scene.current?.setNight(night)
  }, [night])

  useEffect(() => {
    readyRef.current = onReady
  }, [onReady])

  useEffect(() => {
    const el = host.current
    if (!el) return
    let gone = false
    let onScreen = true
    const run = () => scene.current?.setRunning(onScreen && !document.hidden)
    const size = new ResizeObserver(() => scene.current?.resize(...insetRef.current))
    const seen = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting
      run()
    })
    import('./scene/CityScene')
      .then((m) => {
        if (gone) return
        const show = (from?: CityScene) => {
          const s = new m.CityScene(el, from)
          scene.current = s
          s.setNight(nightRef.current, !from)
          s.resize(...insetRef.current)
          s.setState(state.current)
        }
        show()
        swap.current = () => {
          show(scene.current ?? undefined) // the new one disposes of the old
          run()
        }
        size.observe(el)
        seen.observe(el)
        document.addEventListener('visibilitychange', run)
        run()
        setStatus('ready')
        readyRef.current()
      })
      .catch((err) => {
        console.error('3D city unavailable', err)
        if (gone) return
        setStatus('failed')
        readyRef.current()
      })
    return () => {
      gone = true
      swap.current = null
      size.disconnect()
      seen.disconnect()
      document.removeEventListener('visibilitychange', run)
      scene.current?.dispose()
      scene.current = null
    }
  }, [])

  if (status === 'failed') return <div className="flex h-full items-center justify-center p-4">{fallback}</div>
  return (
    <div
      ref={host}
      role="img"
      aria-label="3D view of the city"
      className={`h-full w-full transition-opacity duration-[3500ms] ease-out motion-reduce:duration-500 ${status === 'ready' ? 'opacity-100' : 'opacity-0'}`}
    />
  )
}
