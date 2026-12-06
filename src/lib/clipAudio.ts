// Audio clip helpers: WAV encoding/decoding, silence detection, and finding the
// spoken line in a stretch of audio. Pure functions, no browser APIs.

/**
 * 16-bit PCM WAV. Clips are stored mono (half the size); `channels: 2` writes the
 * same audio to left and right, for playback, because some browser/OS setups play
 * mono files in the left ear only.
 */
export function encodeWav(samples: Float32Array, sampleRate: number, channels: 1 | 2 = 1): Blob {
  const dataBytes = samples.length * 2 * channels
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2 * channels, true)
  view.setUint16(32, 2 * channels, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    const v = s < 0 ? s * 0x8000 : s * 0x7fff
    for (let c = 0; c < channels; c++) view.setInt16(44 + (i * channels + c) * 2, v, true)
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

/** A stereo copy of a WAV clip (same sound in both ears), for playback. */
export async function toStereoWav(wav: Blob): Promise<Blob> {
  const { channels, rate } = decodeWavChannels(new Uint8Array(await wav.arrayBuffer()))
  return channels.length >= 2 ? wav : encodeWav(channels[0], rate, 2)
}

/** Reads a 16-bit PCM WAV (mono or stereo, mixed to mono). */
/** Decodes a 16-bit PCM WAV into one Float32Array per channel. */
export function decodeWavChannels(bytes: Uint8Array): { channels: Float32Array[]; rate: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (o: number) => String.fromCharCode(...bytes.subarray(o, o + 4))
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file')
  let offset = 12
  let count = 1
  let rate = 16000
  let bits = 16
  while (offset + 8 <= bytes.length) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    if (id === 'fmt ') {
      count = view.getUint16(offset + 10, true)
      rate = view.getUint32(offset + 12, true)
      bits = view.getUint16(offset + 22, true)
    } else if (id === 'data') {
      if (bits !== 16) throw new Error('Only 16-bit WAV is supported')
      const frames = Math.floor(Math.min(size, bytes.length - offset - 8) / (2 * count))
      const channels = Array.from({ length: count }, () => new Float32Array(frames))
      for (let i = 0; i < frames; i++)
        for (let c = 0; c < count; c++) channels[c][i] = view.getInt16(offset + 8 + (i * count + c) * 2, true) / 0x8000
      return { channels, rate }
    }
    offset += 8 + size + (size % 2)
  }
  throw new Error('WAV has no audio data')
}

/** Decodes a WAV to a single mono mix (for analysis and waveforms). */
export function decodeWav(bytes: Uint8Array): { samples: Float32Array; rate: number } {
  const { channels, rate } = decodeWavChannels(bytes)
  return { samples: mixMono(channels), rate }
}

/** Encodes one Float32Array per channel (1 or 2) as a 16-bit PCM WAV. */
export function encodeWavChannels(channels: Float32Array[], sampleRate: number): Blob {
  const count = channels.length
  const frames = channels[0]?.length ?? 0
  const dataBytes = frames * 2 * count
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, count, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2 * count, true)
  view.setUint16(32, 2 * count, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < count; c++) {
      const v = Math.max(-1, Math.min(1, channels[c][i]))
      view.setInt16(44 + (i * count + c) * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true)
    }
  return new Blob([buffer], { type: 'audio/wav' })
}

/** Average of the channels. */
export function mixMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]
  const out = new Float32Array(channels[0]?.length ?? 0)
  for (const ch of channels) for (let i = 0; i < out.length; i++) out[i] += ch[i] / channels.length
  return out
}

/**
 * The part of a recording worth storing for a voice line: the line plus some padding,
 * so it can still be widened in the clip editor. Seconds; the whole thing if no line was found.
 */
export function cropAround(line: Span | null, total: number, before: number, after: number): { from: number; to: number } {
  if (!line) return { from: 0, to: total }
  return { from: Math.max(0, line.start - before), to: Math.min(total, line.end + after) }
}

const FRAME_SEC = 0.02

function frameLevels(samples: ArrayLike<number>, rate: number): Float32Array {
  const len = Math.max(1, Math.round(rate * FRAME_SEC))
  const count = Math.floor(samples.length / len)
  const out = new Float32Array(count)
  for (let f = 0; f < count; f++) {
    let sum = 0
    for (let i = f * len; i < (f + 1) * len; i++) sum += samples[i] * samples[i]
    out[f] = Math.sqrt(sum / len)
  }
  return out
}

/** True when no 20 ms stretch is louder than faint background noise. */
export function isSilent(samples: ArrayLike<number>, rate = 16000): boolean {
  const levels = frameLevels(samples, rate)
  let peak = 0
  for (const l of levels) peak = Math.max(peak, l)
  return peak < 0.006
}

export interface Span {
  /** Seconds from the start of the audio. */
  start: number
  end: number
}

/**
 * Finds the spoken line nearest a moment: the run of sound containing `atSec`, or
 * else the last one before it. Short pauses (breaths) don't split a line; longer
 * ones do. Never longer than `maxSec` (the end is kept, the start moves up).
 * Returns null if the audio is silent.
 */
export function findUtterance(samples: ArrayLike<number>, rate: number, atSec: number, maxSec: number): Span | null {
  const levels = frameLevels(samples, rate)
  if (levels.length === 0) return null
  const sorted = [...levels].sort((a, b) => a - b)
  const peak = sorted[sorted.length - 1]
  if (peak < 0.006) return null
  const noise = sorted[Math.floor(sorted.length * 0.2)]
  // Above the noise floor, but for steady sound (music, no quiet parts) settle for
  // a fraction of the peak so it still counts as sound.
  const threshold = Math.max(0.006, Math.min(noise * 3, peak * 0.5), peak * 0.08)

  // Runs of loud frames, merging gaps shorter than half a second.
  const maxGap = Math.round(0.5 / FRAME_SEC)
  const runs: { start: number; end: number }[] = []
  for (let f = 0; f < levels.length; f++) {
    if (levels[f] < threshold) continue
    const last = runs[runs.length - 1]
    if (last && f - last.end <= maxGap) last.end = f
    else runs.push({ start: f, end: f })
  }
  if (runs.length === 0) return null

  const at = Math.min(levels.length - 1, Math.max(0, Math.floor(atSec / FRAME_SEC)))
  const run =
    runs.find((r) => r.start <= at && at <= r.end) ??
    [...runs].reverse().find((r) => r.end < at) ??
    runs[0]

  const total = samples.length / rate
  const end = Math.min(total, (run.end + 1) * FRAME_SEC + 0.25)
  let start = Math.max(0, run.start * FRAME_SEC - 0.15)
  if (end - start > maxSec) start = end - maxSec
  return { start, end }
}

/** Min/max pairs per bucket, for drawing a waveform. */
export function waveformPeaks(samples: Float32Array, buckets: number): { min: Float32Array; max: Float32Array } {
  const min = new Float32Array(buckets)
  const max = new Float32Array(buckets)
  const per = samples.length / buckets
  for (let b = 0; b < buckets; b++) {
    let lo = 0
    let hi = 0
    const from = Math.floor(b * per)
    const to = Math.min(samples.length, Math.floor((b + 1) * per))
    for (let i = from; i < to; i++) {
      if (samples[i] < lo) lo = samples[i]
      if (samples[i] > hi) hi = samples[i]
    }
    min[b] = lo
    max[b] = hi
  }
  return { min, max }
}
