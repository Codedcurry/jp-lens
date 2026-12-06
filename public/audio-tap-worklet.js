// Forwards the shared tab's audio to the main thread in ~85 ms batches, as
// interleaved stereo (left, right, left, right…). Mono input is copied to both sides.
const FRAMES = 4096

class AudioTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.batch = new Float32Array(FRAMES * 2)
    this.filled = 0
  }

  process(inputs) {
    const input = inputs[0]
    if (input && input.length > 0) {
      const left = input[0]
      const right = input[1] ?? input[0]
      for (let i = 0; i < left.length; i++) {
        this.batch[this.filled++] = left[i]
        this.batch[this.filled++] = right[i]
        if (this.filled === this.batch.length) {
          this.port.postMessage(this.batch, [this.batch.buffer])
          this.batch = new Float32Array(FRAMES * 2)
          this.filled = 0
        }
      }
    }
    return true
  }
}

registerProcessor('audio-tap', AudioTap)
