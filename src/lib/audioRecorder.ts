/**
 * Keeps the last few minutes of the shared tab's audio in memory (mono, 16 kHz,
 * 16-bit: about 2 MB a minute), so captures can attach the original voice line,
 * including captures made from the replay. Times are performance.now() milliseconds.
 */
export const CLIP_RATE = 16000

export class AudioRecorder {
  private ctx: AudioContext
  private node: AudioWorkletNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private ring: Int16Array
  private written = 0
  // Resampling state (input rate → 16 kHz, box-filtered).
  private step: number
  private phase = 0
  private acc = 0
  private accCount = 0
  // Time of the newest sample, for mapping times to positions.
  private lastTime = performance.now()

  private constructor(ctx: AudioContext, seconds: number) {
    this.ctx = ctx
    this.step = ctx.sampleRate / CLIP_RATE
    this.ring = new Int16Array(Math.ceil(seconds * CLIP_RATE))
  }

  static async start(stream: MediaStream, bufferSeconds: number): Promise<AudioRecorder> {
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
    for (let i = 0; i < chunk.length; i++) {
      this.acc += chunk[i]
      this.accCount++
      this.phase += 1
      if (this.phase >= this.step) {
        this.phase -= this.step
        const s = Math.max(-1, Math.min(1, this.acc / this.accCount))
        this.ring[this.written % n] = s < 0 ? s * 0x8000 : s * 0x7fff
        this.written++
        this.acc = 0
        this.accCount = 0
      }
    }
    this.lastTime = performance.now()
  }

  /** Oldest time still in the buffer. */
  oldest(): number {
    return this.timeOf(Math.max(0, this.written - this.ring.length))
  }

  private positionOf(time: number): number {
    return Math.round(this.written - ((this.lastTime - time) * CLIP_RATE) / 1000)
  }

  private timeOf(position: number): number {
    return this.lastTime - ((this.written - position) * 1000) / CLIP_RATE
  }

  /**
   * Audio between two times, clamped to what's buffered, plus the time its first
   * sample was recorded. Null if none of it is buffered.
   */
  read(fromTime: number, toTime: number): { samples: Float32Array; startTime: number } | null {
    const n = this.ring.length
    const from = Math.max(this.positionOf(fromTime), this.written - n, 0)
    const to = Math.min(this.positionOf(toTime), this.written)
    if (to - from < CLIP_RATE * 0.2) return null
    const samples = new Float32Array(to - from)
    for (let i = 0; i < samples.length; i++) samples[i] = this.ring[(from + i) % n] / 0x8000
    return { samples, startTime: this.timeOf(from) }
  }

  stop() {
    this.source?.disconnect()
    if (this.node) this.node.port.onmessage = null
    void this.ctx.close()
  }
}
