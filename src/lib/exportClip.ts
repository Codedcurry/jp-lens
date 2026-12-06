import type { SavedClip } from './clips'
import { decodeWavChannels } from './clipAudio'
import { pickMimeType, videoBitrate } from './replay'

/**
 * Turns a saved clip into one video file. The replay is stored as overlapping chunks that
 * can't simply be joined, so the clip is played once, silently, and recorded: the picture is
 * drawn onto a canvas (which hides the jumps between chunks) and the sound comes from the
 * clip's full-quality audio. It takes as long as the clip. Video time follows the audio clock,
 * so the two stay in sync.
 */
export async function renderClip(clip: SavedClip, onProgress: (fraction: number) => void): Promise<Blob> {
  const { segments, inTime, outTime } = clip
  const span = outTime - inTime
  if (segments.length === 0 || span <= 0) throw new Error('This clip has no video')
  const urls = segments.map((s) => URL.createObjectURL(s.blob))
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  const ctx = new AudioContext()
  try {
    // Which chunk holds time t (the latest one that started at or before it).
    const segmentAt = (t: number) => {
      let i = 0
      for (let k = 0; k < segments.length; k++) if (segments[k].start <= t) i = k
      return i
    }
    let current = -1
    const show = async (t: number) => {
      const i = segmentAt(t)
      if (i !== current) {
        current = i
        video.src = urls[i]
        await new Promise((r) => (video.onloadeddata = video.onerror = r))
      }
      video.currentTime = Math.max(0, (t - segments[i].start) / 1000)
      await new Promise((r) => {
        video.onseeked = r
        setTimeout(r, 1500)
      })
    }
    await show(inTime)

    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth || 1280
    canvas.height = video.videoHeight || 720
    const g = canvas.getContext('2d')!
    g.drawImage(video, 0, 0, canvas.width, canvas.height)

    // Sound: the stored audio from inTime to outTime, routed into the recording only.
    const out = ctx.createMediaStreamDestination()
    let source: AudioBufferSourceNode | null = null
    if (clip.audio) {
      const { channels, rate } = decodeWavChannels(new Uint8Array(await clip.audio.wav.arrayBuffer()))
      const buffer = ctx.createBuffer(channels.length, channels[0].length, rate)
      channels.forEach((c, k) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, k))
      source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(out)
    }

    const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...out.stream.getAudioTracks()])
    const mimeType = pickMimeType(!!source, (m) => MediaRecorder.isTypeSupported(m))
    const recorder = new MediaRecorder(stream, {
      mimeType: mimeType || undefined,
      videoBitsPerSecond: videoBitrate(canvas.width, canvas.height),
      audioBitsPerSecond: 192_000,
    })
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
    const stopped = new Promise<void>((r) => (recorder.onstop = () => r()))

    await ctx.resume()
    recorder.start(1000)
    const startAt = ctx.currentTime + 0.05
    source?.start(startAt, Math.max(0, (inTime - (clip.audio?.startTime ?? inTime)) / 1000), span / 1000)
    void video.play()

    // Draw frames until the end, keeping the picture at the audio clock's time.
    await new Promise<void>((resolve) => {
      const frame = async () => {
        const elapsed = Math.max(0, (ctx.currentTime - startAt) * 1000)
        const t = inTime + elapsed
        onProgress(Math.min(1, elapsed / span))
        if (elapsed >= span) return resolve()
        const at = segments[current].start + video.currentTime * 1000
        const next = segments[current + 1]
        // Move to the next chunk when it starts, or re-sync if the picture drifted.
        if ((next && t >= next.start + 200 && segmentAt(t) !== current) || Math.abs(at - t) > 300) {
          await show(t)
          void video.play()
        }
        g.drawImage(video, 0, 0, canvas.width, canvas.height)
        requestAnimationFrame(() => void frame())
      }
      void frame()
    })
    recorder.stop()
    await stopped
    return new Blob(chunks, { type: recorder.mimeType || 'video/webm' })
  } finally {
    video.pause()
    urls.forEach((u) => URL.revokeObjectURL(u))
    void ctx.close()
  }
}

/** A file name from a clip title, safe on every system. */
export function clipFileName(title: string): string {
  const safe = title.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim()
  return `${safe || 'clip'}.webm`
}
