// The demo's first turn as one picture: two lanes, and how little of the work is the player's.
const STEPS: { you?: boolean; text: string }[] = [
  { you: true, text: 'Ask' },
  { text: 'Check every neighborhood' },
  { text: 'Pick the lots' },
  { text: 'Count the cost' },
  { text: 'See who has to move' },
  { you: true, text: 'Decide' },
  { text: 'Build it' },
  { you: true, text: 'Enjoy your city' },
]

// Time runs left to right on wide screens, and top to bottom on phones.
export default function WhoDoesWhat() {
  return (
    <section className="pt-20 pb-16">
      <h2 className="mb-10 text-3xl font-medium tracking-tight text-balance lg:text-4xl">You ask and decide. It does the legwork.</h2>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm lg:grid-flow-col lg:grid-cols-[auto_repeat(8,minmax(0,1fr))] lg:grid-rows-2 lg:gap-x-2 lg:gap-y-4">
        <p className="col-start-1 row-start-1 self-center font-semibold lg:pr-4">You</p>
        <p className="col-start-2 row-start-1 self-center font-semibold lg:col-start-1 lg:row-start-2 lg:pr-4">City manager</p>
        <ol className="contents">
          {STEPS.map(({ you, text }, i) => (
            <li
              key={text}
              style={{ '--at': i + 2 } as React.CSSProperties}
              className={`row-start-(--at) flex min-h-14 items-center rounded-lg px-3 py-2 lg:col-start-(--at) lg:min-h-20 lg:justify-center lg:text-center ${
                you ? 'col-start-1 bg-blue-500/30 lg:row-start-1' : 'col-start-2 bg-white/10 lg:row-start-2'
              }`}
            >
              <span className="sr-only">{you ? 'You: ' : 'City manager: '}</span>
              {text}
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}
