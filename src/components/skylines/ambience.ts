// Quiet background sound, made in the browser with Web Audio: a breeze, a few birds,
// and sparse soft notes over a slow warm pad. No audio files.

const LEVEL = 0.55
const FADE_IN = 5 // seconds
const midi = (n: number) => 440 * 2 ** ((n - 69) / 12)

/** Slow chords in D, low and open. The bell notes are drawn from the one that is sounding. */
const CHORDS = [
  [38, 57, 62, 66, 69],
  [43, 59, 62, 66, 71],
  [35, 57, 62, 66, 69],
  [40, 59, 62, 67, 71],
]
const CHORD_SECONDS = 15

export class Ambience {
  private ctx = new AudioContext()
  private master = this.ctx.createGain()
  private room = this.ctx.createConvolver()
  private timers = new Set<number>()
  private chord = 0
  private begun = false
  private wanted = false
  /** Crickets instead of birds. */
  night = false

  constructor(private onChange: (audible: boolean) => void) {
    this.master.gain.value = 0
    const soften = this.ctx.createDynamicsCompressor()
    this.master.connect(soften).connect(this.ctx.destination)
    this.room.buffer = this.echo(4.5)
    const wet = this.ctx.createGain()
    wet.gain.value = 0.7
    this.room.connect(wet).connect(this.master)
    this.ctx.onstatechange = () => this.report()
  }

  get audible() {
    return this.wanted && this.ctx.state === 'running'
  }

  /** Browsers may refuse until the visitor's first click or key; call again then. */
  start() {
    this.wanted = true
    // Resolves only once the browser allows sound.
    void this.ctx.resume().then(() => {
      if (!this.wanted || this.ctx.state !== 'running') return
      if (!this.begun) {
        this.begun = true
        this.breeze()
        this.pad()
        this.after(3, () => this.bells())
        this.after(5, () => this.birds())
      }
      this.fade(LEVEL, FADE_IN)
      this.report()
    }).catch(() => {})
  }

  mute() {
    this.wanted = false
    this.fade(0, 0.8)
    this.report()
  }

  /** Silent while the tab is in the background. */
  setHidden(hidden: boolean) {
    if (!this.begun) return
    void (hidden ? this.ctx.suspend() : this.ctx.resume()).catch(() => {})
  }

  dispose() {
    this.timers.forEach(clearTimeout)
    this.ctx.onstatechange = null
    void this.ctx.close()
  }

  private report() {
    this.onChange(this.audible)
  }

  private fade(to: number, seconds: number) {
    const now = this.ctx.currentTime
    const g = this.master.gain
    g.cancelScheduledValues(now)
    g.setValueAtTime(g.value, now)
    g.linearRampToValueAtTime(to, now + seconds)
  }

  private after(seconds: number, run: () => void) {
    const id = window.setTimeout(() => {
      this.timers.delete(id)
      run()
    }, seconds * 1000)
    this.timers.add(id)
  }

  private noise(seconds: number) {
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * seconds, this.ctx.sampleRate)
    const d = buffer.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    return buffer
  }

  /** A soft, dark room tail. */
  private echo(seconds: number) {
    const n = Math.floor(this.ctx.sampleRate * seconds)
    const buffer = this.ctx.createBuffer(2, n, this.ctx.sampleRate)
    for (let ch = 0; ch < 2; ch++) {
      const d = buffer.getChannelData(ch)
      let low = 0
      for (let i = 0; i < n; i++) {
        const t = i / n
        low += (Math.random() * 2 - 1 - low) * (0.45 - 0.35 * t)
        d[i] = low * (1 - t) ** 3 * Math.min(1, i / 900)
      }
    }
    return buffer
  }

  private breeze() {
    const src = this.ctx.createBufferSource()
    src.buffer = this.noise(7)
    src.loop = true
    const band = this.ctx.createBiquadFilter()
    band.type = 'lowpass'
    band.frequency.value = 420
    const level = this.ctx.createGain()
    level.gain.value = 0.045
    // Two slow waves that never line up, so gusts come and go.
    for (const [rate, depth, target] of [[0.07, 0.02, level.gain], [0.043, 170, band.frequency]] as const) {
      const wave = this.ctx.createOscillator()
      const amount = this.ctx.createGain()
      wave.frequency.value = rate
      amount.gain.value = depth
      wave.connect(amount).connect(target)
      wave.start()
    }
    src.connect(band).connect(level).connect(this.master)
    src.start()
  }

  private pad() {
    // While the tab is hidden the audio clock stops; wait rather than pile notes up.
    if (this.ctx.state === 'running') {
      this.chord = (this.chord + 1) % CHORDS.length
      const now = this.ctx.currentTime
      const warm = this.ctx.createBiquadFilter()
      warm.type = 'lowpass'
      warm.frequency.value = 520
      const swell = this.ctx.createGain()
      swell.gain.setValueAtTime(0, now)
      swell.gain.linearRampToValueAtTime(0.034, now + 6)
      swell.gain.setValueAtTime(0.034, now + CHORD_SECONDS - 3)
      swell.gain.linearRampToValueAtTime(0, now + CHORD_SECONDS + 5)
      warm.connect(swell)
      swell.connect(this.master)
      swell.connect(this.room)
      for (const note of CHORDS[this.chord])
        for (const detune of [-4, 4]) {
          const o = this.ctx.createOscillator()
          o.type = 'triangle'
          o.frequency.value = midi(note)
          o.detune.value = detune
          o.connect(warm)
          o.start(now)
          o.stop(now + CHORD_SECONDS + 5.2)
        }
    }
    this.after(CHORD_SECONDS, () => this.pad())
  }

  private bells() {
    if (this.ctx.state === 'running') {
      const notes = CHORDS[this.chord].slice(1)
      const count = Math.random() < 0.35 ? 2 : 1
      for (let i = 0; i < count; i++) {
        const note = notes[Math.floor(Math.random() * notes.length)] + (Math.random() < 0.6 ? 12 : 0)
        this.bell(midi(note), this.ctx.currentTime + i * (0.32 + Math.random() * 0.2))
      }
    }
    this.after(1.8 + Math.random() * 3.4, () => this.bells())
  }

  /** One felt-soft note, somewhere between a music box and a piano. */
  private bell(freq: number, at: number) {
    const pan = this.ctx.createStereoPanner()
    pan.pan.value = Math.random() * 1.1 - 0.55
    pan.connect(this.master)
    pan.connect(this.room)
    const loud = 0.035 + Math.random() * 0.025
    for (const [ratio, share, ring] of [[1, 1, 3.2], [2, 0.22, 1.8], [3.01, 0.07, 0.8]]) {
      const o = this.ctx.createOscillator()
      const g = this.ctx.createGain()
      o.frequency.value = freq * ratio
      g.gain.setValueAtTime(0, at)
      g.gain.linearRampToValueAtTime(loud * share, at + 0.018)
      g.gain.exponentialRampToValueAtTime(0.0001, at + ring)
      o.connect(g).connect(pan)
      o.start(at)
      o.stop(at + ring + 0.05)
    }
  }

  /** Birdsong by day, crickets in threes by night. */
  private birds() {
    if (this.ctx.state === 'running') {
      const pan = this.ctx.createStereoPanner()
      pan.pan.value = Math.random() * 1.6 - 0.8
      const far = this.ctx.createGain()
      far.gain.value = 0.25
      pan.connect(far).connect(this.master)
      pan.connect(this.room)
      const { night } = this
      const base = night ? 4100 + Math.random() * 500 : 2300 + Math.random() * 1300
      const chirps = night ? 6 + Math.floor(Math.random() * 4) * 3 : 2 + Math.floor(Math.random() * 4)
      let at = this.ctx.currentTime + 0.05
      for (let i = 0; i < chirps; i++) {
        const long = night ? 0.035 : 0.07 + Math.random() * 0.09
        const from = night ? base : base * (0.92 + Math.random() * 0.2)
        const o = this.ctx.createOscillator()
        const g = this.ctx.createGain()
        o.frequency.setValueAtTime(from, at)
        o.frequency.exponentialRampToValueAtTime(from * (night ? 1.01 : Math.random() < 0.5 ? 1.22 : 0.84), at + long)
        g.gain.setValueAtTime(0, at)
        g.gain.linearRampToValueAtTime(night ? 0.005 : 0.011, at + long * 0.3)
        g.gain.linearRampToValueAtTime(0, at + long)
        o.connect(g).connect(pan)
        o.start(at)
        o.stop(at + long + 0.02)
        at += long + (night ? (i % 3 === 2 ? 0.32 : 0.025) : 0.05 + Math.random() * 0.12)
      }
    }
    this.after(4 + Math.random() * 9, () => this.birds())
  }
}
