import SkylinesDemo from './SkylinesDemo'
import SkylinesStory from './SkylinesStory'

// The demo's own page at /skylines: the town fills the screen, the story follows below.
export default function SkylinesPage() {
  return (
    <main className="text-white">
      <SkylinesDemo />
      <div className="mx-auto max-w-5xl px-4">
        <SkylinesStory />
      </div>
    </main>
  )
}
