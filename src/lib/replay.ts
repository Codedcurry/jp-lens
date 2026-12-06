/**
 * Instant replay: records the shared screen (with its audio) into short WebM
 * segments and keeps the last few seconds to minutes. Each segment is a complete file, so old
 * ones can be dropped and any one can be played on its own. Segments overlap by a
 * moment so there are no gaps. Times are performance.now() milliseconds.
 */
export interface Segment {
  /** When the segment's first frame was recorded. */
  start: number
  end: number
  blob: Blob
}

const SEGMENT_MS = 8000
const OVERLAP_MS = 400

interface Active {
  recorder: MediaRecorder
  start: number
  chunks: Blob[]
  lastData: number
}

/**
 * Codec for the replay recording. H.264 first: browsers can usually encode it on the
 * graphics chip, leaving the processor free for the video you're watching. VP8 next,
 * which is much cheaper to encode in software than VP9.
 */
export function pickMimeType(hasAudio: boolean, isSupported: (mime: string) => boolean): string {
  const video = ['h264', 'avc1', 'vp8', 'vp9']
  const options = video.map((v) => `video/webm;codecs=${v}${hasAudio ? ',opus' : ''}`)
  return [...options, 'video/webm'].find(isSupported) ?? ''
}

/** Bits per second for a recording of this size: enough for paused text to stay readable. */
export function videoBitrate(width: number, height: number): number {
  return Math.round(Math.min(4_000_000, Math.max(1_000_000, width * height * 1.5)))
}

/** Where the replay starts: the chosen length before the newest recorded moment. */
export function replayStart(segments: Segment[], keepMs: number): number {
  if (segments.length === 0) return 0
  const last = Math.max(...segments.map((s) => s.end))
  return Math.max(segments[0].start, last - keepMs)
}

export class ReplayBuffer {
  private done: Segment[] = []
  private active: Active[] = []
  private timer: number | null = null
  private mimeType: string
  private keepMs: number
  private stream: MediaStream

  constructor(stream: MediaStream, keepSeconds: number) {
    this.stream = stream
    this.keepMs = keepSeconds * 1000
    this.mimeType = pickMimeType(stream.getAudioTracks().length > 0, (m) => MediaRecorder.isTypeSupported(m))
  }

  start() {
    this.begin()
    this.timer = window.setInterval(() => {
      const old = this.active[this.active.length - 1]
      this.begin()
      window.setTimeout(() => this.finish(old), OVERLAP_MS)
    }, SEGMENT_MS)
  }

  get keepSeconds() {
    return this.keepMs / 1000
  }

  setKeepSeconds(seconds: number) {
    this.keepMs = seconds * 1000
    this.prune()
  }

  private begin() {
    const track = this.stream.getVideoTracks()[0]
    const { width = 1280, height = 720 } = track?.getSettings() ?? {}
    const bits = videoBitrate(width, height)
    const recorder = new MediaRecorder(this.stream, { mimeType: this.mimeType || undefined, videoBitsPerSecond: bits })
    const a: Active = { recorder, start: performance.now(), chunks: [], lastData: performance.now() }
    recorder.onstart = () => (a.start = performance.now())
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) a.chunks.push(e.data)
      a.lastData = performance.now()
    }
    recorder.start(1000)
    this.active.push(a)
  }

  private finish(a: Active | undefined) {
    if (!a || a.recorder.state === 'inactive') return
    a.recorder.onstop = () => {
      this.active = this.active.filter((x) => x !== a)
      if (a.chunks.length > 0) {
        this.done.push({ start: a.start, end: performance.now(), blob: new Blob(a.chunks, { type: a.recorder.mimeType }) })
      }
      this.prune()
    }
    a.recorder.stop()
  }

  private prune() {
    const cutoff = performance.now() - this.keepMs
    this.done = this.done.filter((s) => s.end > cutoff)
  }

  /** Everything buffered so far, including the part of the current segment recorded up to now. */
  async snapshot(): Promise<Segment[]> {
    const partial = await Promise.all(
      this.active
        .filter((a) => a.recorder.state === 'recording')
        .map(
          (a) =>
            new Promise<Segment | null>((resolve) => {
              const before = a.chunks.length
              const onData = () => {
                a.recorder.removeEventListener('dataavailable', onData)
                // The handler above has already stored the chunk.
                resolve(a.chunks.length > 0 ? { start: a.start, end: a.lastData, blob: new Blob(a.chunks, { type: a.recorder.mimeType }) } : null)
              }
              a.recorder.addEventListener('dataavailable', onData)
              a.recorder.requestData()
              // If no new data comes (e.g. nothing changed), fall back to what we have.
              window.setTimeout(() => {
                if (a.chunks.length === before) onData()
              }, 600)
            }),
        ),
    )
    return [...this.done, ...partial.filter((s): s is Segment => !!s)].sort((x, y) => x.start - y.start)
  }

  /** Stops recording; what was recorded stays available. */
  stop() {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
    for (const a of [...this.active]) this.finish(a)
  }
}
