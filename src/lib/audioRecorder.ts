/**
 * Keeps the last few seconds of the shared tab's audio in memory, so a capture can
 * attach the original voice line. Positions are absolute sample counts since start.
 */
export class AudioRecorder {
  private ctx: AudioContext
  private node: AudioWorkletNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private ring: Float32Array
  private written = 0
  readonly sampleRate: number

  private constructor(ctx: AudioContext, seconds: number) {
    this.ctx = ctx
    this.sampleRate = ctx.sampleRate
    this.ring = new Float32Array(Math.ceil(seconds * ctx.sampleRate))
  }

  static async start(stream: MediaStream, bufferSeconds = 40): Promise<AudioRecorder> {
    const ctx = new AudioContext()
    const rec = new AudioRecorder(ctx, bufferSeconds)
    await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}audio-tap-worklet.js`)
    rec.source = ctx.createMediaStreamSource(stream)
    rec.node = new AudioWorkletNode(ctx, 'audio-tap')
    rec.node.port.onmessage = (e: MessageEvent<Float32Array>) => rec.push(e.data)
    // Route through a muted gain to the output so the browser keeps the node running,
    // without echoing the tab's audio back out of the speakers.
    const mute = ctx.createGain()
    mute.gain.value = 0
    rec.source.connect(rec.node).connect(mute).connect(ctx.destination)
    await ctx.resume()
    return rec
  }

  private push(chunk: Float32Array) {
    const n = this.ring.length
    for (let i = 0; i < chunk.length; i++) this.ring[(this.written + i) % n] = chunk[i]
    this.written += chunk.length
  }

  /** Current position, in samples. */
  now(): number {
    return this.written
  }

  /** Extracts [from, to) as a WAV blob. Returns null if that audio is silent or no longer buffered. */
  extract(from: number, to: number): Blob | null {
    const n = this.ring.length
    from = Math.max(from, this.written - n, 0)
    to = Math.min(to, this.written)
    if (to - from < this.sampleRate * 0.3) return null

    // Downsample to ~24 kHz to keep stored clips small; speech doesn't need more.
    const factor = Math.max(1, Math.floor(this.sampleRate / 24000))
    const outLen = Math.floor((to - from) / factor)
    const out = new Float32Array(outLen)
    let peak = 0
    for (let i = 0; i < outLen; i++) {
      let s = 0
      for (let k = 0; k < factor; k++) s += this.ring[(from + i * factor + k) % n]
      out[i] = s / factor
      peak = Math.max(peak, Math.abs(out[i]))
    }
    if (peak < 0.005) return null
    return encodeWav(out, this.sampleRate / factor)
  }

  stop() {
    this.source?.disconnect()
    if (this.node) this.node.port.onmessage = null
    void this.ctx.close()
  }
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([buffer], { type: 'audio/wav' })
}
