/**
 * Keeps the last stretch of the shared tab's audio in memory at full quality (the
 * browser's own sample rate, usually 48 kHz, in stereo, 16-bit: about 11 MB a minute),
 * so captures can attach the original voice line, including captures made from the
 * replay. Times are performance.now() milliseconds.
 */
export interface AudioWindow {
  /** One array per channel (left, right). */
  channels: Float32Array[]
  rate: number
  /** Recording time (ms) of the first sample. */
  startTime: number
}

export class AudioRecorder {
  readonly rate: number
  private ctx: AudioContext
  private node: AudioWorkletNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  /** Interleaved stereo frames. */
  private ring: Int16Array
  private frames: number
  private written = 0
  // Time of the newest sample, for mapping times to positions.
  private lastTime = performance.now()

  private constructor(ctx: AudioContext, seconds: number) {
    this.ctx = ctx
    this.rate = ctx.sampleRate
    this.frames = Math.ceil(seconds * this.rate)
    this.ring = new Int16Array(this.frames * 2)
  }

  static async start(stream: MediaStream, bufferSeconds: number): Promise<AudioRecorder> {
    const ctx = new AudioContext()
    const rec = new AudioRecorder(ctx, bufferSeconds)
    await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}audio-tap-worklet.js`)
    rec.source = ctx.createMediaStreamSource(stream)
    rec.node = new AudioWorkletNode(ctx, 'audio-tap', { channelCount: 2, channelCountMode: 'explicit' })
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
    const n = this.frames
    for (let i = 0; i + 1 < chunk.length; i += 2) {
      const at = (this.written % n) * 2
      for (let c = 0; c < 2; c++) {
        const s = Math.max(-1, Math.min(1, chunk[i + c]))
        this.ring[at + c] = s < 0 ? s * 0x8000 : s * 0x7fff
      }
      this.written++
    }
    this.lastTime = performance.now()
  }

  /** Changes how many seconds are kept, keeping as much of the newest audio as fits. */
  resize(seconds: number) {
    const frames = Math.ceil(seconds * this.rate)
    if (frames === this.frames) return
    const ring = new Int16Array(frames * 2)
    const keep = Math.min(frames, this.frames, this.written)
    for (let k = 0; k < keep; k++) {
      const pos = this.written - keep + k
      const from = (pos % this.frames) * 2
      const to = (pos % frames) * 2
      ring[to] = this.ring[from]
      ring[to + 1] = this.ring[from + 1]
    }
    this.ring = ring
    this.frames = frames
  }

  private positionOf(time: number): number {
    return Math.round(this.written - ((this.lastTime - time) * this.rate) / 1000)
  }

  private timeOf(position: number): number {
    return this.lastTime - ((this.written - position) * 1000) / this.rate
  }

  /**
   * Audio between two times, clamped to what's buffered, plus the time its first
   * sample was recorded. Null if less than 0.2 s of it is buffered.
   */
  read(fromTime: number, toTime: number): AudioWindow | null {
    const n = this.frames
    const from = Math.max(this.positionOf(fromTime), this.written - n, 0)
    const to = Math.min(this.positionOf(toTime), this.written)
    if (to - from < this.rate * 0.2) return null
    const left = new Float32Array(to - from)
    const right = new Float32Array(to - from)
    for (let i = 0; i < left.length; i++) {
      const at = ((from + i) % n) * 2
      left[i] = this.ring[at] / 0x8000
      right[i] = this.ring[at + 1] / 0x8000
    }
    return { channels: [left, right], rate: this.rate, startTime: this.timeOf(from) }
  }

  stop() {
    this.source?.disconnect()
    if (this.node) this.node.port.onmessage = null
    void this.ctx.close()
  }
}
