import SkylinesDemo from './SkylinesDemo'
import SkylinesStory from './SkylinesStory'
import WhoDoesWhat from './WhoDoesWhat'

// The demo's own page at /skylines: the town fills the screen, then who does what, then the story.
export default function SkylinesPage() {
  return (
    <main className="text-white">
      <SkylinesDemo />
      <div className="mx-auto max-w-5xl px-4">
        <WhoDoesWhat />
        <SkylinesStory />
      </div>
    </main>
  )
}
