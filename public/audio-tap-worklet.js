// Forwards the shared tab's audio (mixed to mono) to the main thread in ~85 ms batches.
class AudioTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.batch = new Float32Array(4096)
    this.filled = 0
  }

  process(inputs) {
    const input = inputs[0]
    if (input && input.length > 0) {
      const frames = input[0].length
      for (let i = 0; i < frames; i++) {
        let s = 0
        for (let c = 0; c < input.length; c++) s += input[c][i]
        this.batch[this.filled++] = s / input.length
        if (this.filled === this.batch.length) {
          this.port.postMessage(this.batch, [this.batch.buffer])
          this.batch = new Float32Array(4096)
          this.filled = 0
        }
      }
    }
    return true
  }
}

registerProcessor('audio-tap', AudioTap)
