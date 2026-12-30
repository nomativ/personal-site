import Link from '../Link'
import SkylinesDemo from './SkylinesDemo'
import SkylinesStory from './SkylinesStory'

// The demo's own page at /skylines.
export default function SkylinesPage() {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-10 text-white">
      <div className="flex items-center justify-between">
        <Link text="Edgar Priday" url="/" />
      </div>
      <h1 className="section-title">skylines-mcp</h1>
      <SkylinesDemo />
      <SkylinesStory />
    </main>
  )
}
