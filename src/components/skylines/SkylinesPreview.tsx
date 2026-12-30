import Button from '../Button'
import Tag from '../Tag'

// Home page preview that links to the demo's own page. Copy and look are placeholders.
export default function SkylinesPreview() {
  return (
    <section id="skylines" className="mx-auto mt-10 flex w-full max-w-[900px] flex-col items-start gap-4 px-4 text-white">
      <Tag label="AI UX" />
      <h2 className="section-title">skylines-mcp</h2>
      <p className="text-white/70">An AI agent that plans and builds a small city with you. Try it in the browser.</p>
      <Button text="Play the demo" url="/skylines" />
    </section>
  )
}
