import type { ClubSound } from './club-sounds'

// The Club's sounds, made by Web Audio rather than downloaded: a chip
// clack, a drumroll, a cha-ching and a womp.

let context: AudioContext | undefined

function audio() {
  context ??= new AudioContext()
  if (context.state === 'suspended') void context.resume()
  return context
}

function noise(ctx: AudioContext, seconds: number) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  return buffer
}

/** A burst of filtered noise into `out`: a chip, a drum hit, a cymbal. */
function hit(
  ctx: AudioContext,
  out: AudioNode,
  at: number,
  opts: { freq: number; q: number; gain: number; length: number }
) {
  const source = ctx.createBufferSource()
  source.buffer = noise(ctx, opts.length)
  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.value = opts.freq
  filter.Q.value = opts.q
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(opts.gain, at)
  gain.gain.exponentialRampToValueAtTime(0.001, at + opts.length)
  source.connect(filter).connect(gain).connect(out)
  source.start(at)
  source.stop(at + opts.length)
}

/** A tone into `out` that rings and fades, or slides from one pitch to another. */
function tone(
  ctx: AudioContext,
  out: AudioNode,
  at: number,
  opts: { type: OscillatorType; from: number; to?: number; gain: number; length: number }
) {
  const osc = ctx.createOscillator()
  osc.type = opts.type
  osc.frequency.setValueAtTime(opts.from, at)
  if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, at + opts.length)
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(opts.gain, at)
  gain.gain.exponentialRampToValueAtTime(0.001, at + opts.length)
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = 2400
  osc.connect(filter).connect(gain).connect(out)
  osc.start(at)
  osc.stop(at + opts.length)
}

/**
 * Plays `sound`, scheduled ahead in Web Audio, and returns what silences the
 * rest of it: each sound goes out through its own gain, cut off at once.
 */
export function synth(sound: ClubSound): () => void {
  const ctx = audio()
  const out = ctx.createGain()
  out.connect(ctx.destination)
  const now = ctx.currentTime + 0.01
  if (sound === 'bet') {
    // Two chips landing on the felt.
    hit(ctx, out, now, { freq: 2600, q: 6, gain: 0.5, length: 0.05 })
    hit(ctx, out, now + 0.07, { freq: 3100, q: 6, gain: 0.35, length: 0.05 })
  } else if (sound === 'drumroll') {
    // Snare hits closer and louder, then a crash.
    for (let i = 0; i < 26; i++)
      hit(ctx, out, now + i * 0.05, { freq: 1800, q: 1.2, gain: 0.08 + i * 0.008, length: 0.06 })
    hit(ctx, out, now + 1.32, { freq: 6000, q: 0.6, gain: 0.35, length: 0.9 })
  } else if (sound === 'win') {
    // Cha-ching: the drawer, then two bells.
    hit(ctx, out, now, { freq: 4000, q: 2, gain: 0.3, length: 0.08 })
    tone(ctx, out, now + 0.08, { type: 'triangle', from: 1318, gain: 0.25, length: 0.6 })
    tone(ctx, out, now + 0.2, { type: 'triangle', from: 1760, gain: 0.25, length: 0.9 })
  } else {
    // Womp womp.
    tone(ctx, out, now, { type: 'sawtooth', from: 330, to: 260, gain: 0.12, length: 0.35 })
    tone(ctx, out, now + 0.4, { type: 'sawtooth', from: 280, to: 180, gain: 0.12, length: 0.7 })
  }
  return () => out.disconnect()
}
