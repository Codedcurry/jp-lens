// Unit tests for clip audio logic. Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeWav, encodeWav, findUtterance, isSilent, toStereoWav } from './clipAudio.ts'

const RATE = 16000

/** Builds a signal from [seconds, kind] pieces: 'tone' = speech-like sound, 'quiet' = near silence, 'music' = quieter steady sound. */
function signal(pieces: [number, 'tone' | 'quiet' | 'music'][]): Float32Array {
  const total = pieces.reduce((s, [sec]) => s + Math.round(sec * RATE), 0)
  const out = new Float32Array(total)
  let i = 0
  for (const [sec, kind] of pieces) {
    const n = Math.round(sec * RATE)
    for (let k = 0; k < n; k++, i++) {
      const t = i / RATE
      if (kind === 'tone') out[i] = 0.5 * Math.sin(2 * Math.PI * 220 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t))
      else if (kind === 'music') out[i] = 0.08 * Math.sin(2 * Math.PI * 440 * t)
      else out[i] = (Math.random() - 0.5) * 0.002
    }
  }
  return out
}

const near = (actual: number, expected: number, tolerance: number, label: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ≈${expected}, got ${actual}`)

test('WAV encode/decode round-trips samples and sample rate', async () => {
  const samples = signal([[0.5, 'tone']])
  const wav = encodeWav(samples, RATE)
  assert.equal(wav.type, 'audio/wav')
  const decoded = decodeWav(new Uint8Array(await wav.arrayBuffer()))
  assert.equal(decoded.rate, RATE)
  assert.equal(decoded.samples.length, samples.length)
  for (let i = 0; i < samples.length; i += 997) near(decoded.samples[i], samples[i], 1 / 16000, `sample ${i}`)
})

test('stereo WAV puts the same sound in both ears (left and right channels)', async () => {
  const samples = signal([[0.25, 'tone']])
  const bytes = new Uint8Array(await encodeWav(samples, RATE, 2).arrayBuffer())
  const view = new DataView(bytes.buffer)
  assert.equal(view.getUint16(22, true), 2, 'header says 2 channels')
  assert.equal(bytes.length, 44 + samples.length * 4)
  for (let i = 0; i < samples.length; i += 401) {
    const left = view.getInt16(44 + i * 4, true)
    const right = view.getInt16(44 + i * 4 + 2, true)
    assert.equal(left, right, `frame ${i}: left ${left} vs right ${right}`)
  }
  const decoded = decodeWav(bytes)
  assert.equal(decoded.samples.length, samples.length)
})

test('toStereoWav turns a mono clip into a stereo one with the same audio', async () => {
  const samples = signal([[0.25, 'tone']])
  const stereo = await toStereoWav(encodeWav(samples, RATE))
  const bytes = new Uint8Array(await stereo.arrayBuffer())
  assert.equal(new DataView(bytes.buffer).getUint16(22, true), 2)
  const decoded = decodeWav(bytes)
  assert.equal(decoded.rate, RATE)
  for (let i = 0; i < samples.length; i += 997) near(decoded.samples[i], samples[i], 1 / 16000, `sample ${i}`)
})

test('silence is detected as silent, speech is not', () => {
  assert.equal(isSilent(signal([[2, 'quiet']])), true)
  assert.equal(isSilent(signal([[1, 'quiet'], [0.5, 'tone'], [1, 'quiet']])), false)
})

test('pausing after a line: picks the line and cuts the trailing silence', () => {
  // 1s quiet, 1.5s line, 0.3s breath, 1s more of the line, then 2s of silence from pausing.
  const s = signal([[1, 'quiet'], [1.5, 'tone'], [0.3, 'quiet'], [1, 'tone'], [2, 'quiet']])
  const u = findUtterance(s, RATE, s.length / RATE, 10)
  assert.ok(u, 'expected an utterance')
  near(u.start, 1.0, 0.3, 'start')
  near(u.end, 3.8, 0.35, 'end')
})

test('a long pause separates lines: only the last line is picked', () => {
  const s = signal([[0.5, 'quiet'], [1.5, 'tone'], [1.2, 'quiet'], [1, 'tone'], [1.5, 'quiet']])
  const u = findUtterance(s, RATE, s.length / RATE, 10)
  assert.ok(u)
  near(u.start, 3.2, 0.3, 'start')
  near(u.end, 4.2, 0.35, 'end')
})

test('a time inside an earlier line picks that line', () => {
  const s = signal([[0.5, 'quiet'], [1.5, 'tone'], [1.2, 'quiet'], [1, 'tone'], [1.5, 'quiet']])
  const u = findUtterance(s, RATE, 1.2, 10)
  assert.ok(u)
  near(u.start, 0.5, 0.3, 'start')
  near(u.end, 2.0, 0.35, 'end')
})

test('constant background sound with no gaps: takes the last maxSeconds before the time', () => {
  const s = signal([[12, 'music']])
  const u = findUtterance(s, RATE, 12, 6)
  assert.ok(u)
  near(u.end, 12, 0.35, 'end')
  near(u.end - u.start, 6, 0.05, 'length')
})

test('a line longer than maxSeconds is capped to its last maxSeconds', () => {
  const s = signal([[0.5, 'quiet'], [9, 'tone'], [1, 'quiet']])
  const u = findUtterance(s, RATE, s.length / RATE, 4)
  assert.ok(u)
  near(u.end, 9.5, 0.35, 'end')
  near(u.end - u.start, 4, 0.05, 'length')
})

test('all silence: no utterance', () => {
  assert.equal(findUtterance(signal([[3, 'quiet']]), RATE, 3, 6), null)
})

// ---- Full-quality stereo clips ----
import { cropAround, decodeWavChannels, encodeWavChannels, mixMono } from './clipAudio.ts'

const HI = 48000
const sine = (freq: number, sec: number, amp = 0.5) =>
  Float32Array.from({ length: Math.round(sec * HI) }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / HI))

/** Strength of one frequency in a signal (Goertzel), 0..~amp/2. */
function strength(x: Float32Array, freq: number, rate: number): number {
  const w = (2 * Math.PI * freq) / rate
  let s1 = 0
  let s2 = 0
  for (const v of x) {
    const s0 = v + 2 * Math.cos(w) * s1 - s2
    s2 = s1
    s1 = s0
  }
  return Math.sqrt(s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2) / x.length
}

test('true stereo WAV keeps different left and right channels at 48 kHz', async () => {
  const left = sine(300, 0.5)
  const right = sine(500, 0.5)
  const wav = encodeWavChannels([left, right], HI)
  const { channels, rate } = decodeWavChannels(new Uint8Array(await wav.arrayBuffer()))
  assert.equal(rate, HI)
  assert.equal(channels.length, 2)
  assert.ok(strength(channels[0], 300, HI) > 10 * strength(channels[0], 500, HI), 'left is the 300 Hz tone')
  assert.ok(strength(channels[1], 500, HI) > 10 * strength(channels[1], 300, HI), 'right is the 500 Hz tone')
})

test('high frequencies (10 kHz) survive a 48 kHz clip', async () => {
  const x = sine(10000, 0.5, 0.3)
  const wav = encodeWavChannels([x, x], HI)
  const { channels } = decodeWavChannels(new Uint8Array(await wav.arrayBuffer()))
  near(strength(channels[0], 10000, HI), strength(x, 10000, HI), 0.01, '10 kHz strength')
})

test('toStereoWav leaves a true stereo clip unchanged', async () => {
  const wav = encodeWavChannels([sine(300, 0.3), sine(500, 0.3)], HI)
  const out = await toStereoWav(wav)
  const { channels } = decodeWavChannels(new Uint8Array(await out.arrayBuffer()))
  assert.ok(strength(channels[0], 300, HI) > 10 * strength(channels[0], 500, HI), 'left still 300 Hz')
  assert.ok(strength(channels[1], 500, HI) > 10 * strength(channels[1], 300, HI), 'right still 500 Hz')
})

test('decodeWav still gives a mono mix of a stereo clip (for waveforms)', async () => {
  const wav = encodeWavChannels([sine(300, 0.2), new Float32Array(Math.round(0.2 * HI))], HI)
  const { samples, rate } = decodeWav(new Uint8Array(await wav.arrayBuffer()))
  assert.equal(rate, HI)
  near(strength(samples, 300, HI), strength(sine(300, 0.2), 300, HI) / 2, 0.01, 'half-strength mix')
})

test('mixMono averages channels', () => {
  const m = mixMono([Float32Array.from([1, 0.5]), Float32Array.from([0, 0.5])])
  assert.deepEqual([...m], [0.5, 0.5])
})

test('cropAround keeps the line plus padding, clamped to the recording', () => {
  assert.deepEqual(cropAround({ start: 6, end: 9 }, 14, 3, 2), { from: 3, to: 11 })
  assert.deepEqual(cropAround({ start: 1, end: 13 }, 14, 3, 2), { from: 0, to: 14 })
  assert.deepEqual(cropAround(null, 14, 3, 2), { from: 0, to: 14 })
})
