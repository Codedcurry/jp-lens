/** A rectangle in normalized coordinates (0..1) of the shared video frame. */
export interface Region {
  x: number
  y: number
  w: number
  h: number
}

export const FULL_REGION: Region = { x: 0, y: 0, w: 1, h: 1 }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function clampRegion(r: Region, min = 0.01): Region {
  const w = clamp(r.w, min, 1)
  const h = clamp(r.h, min, 1)
  return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h }
}

/** Copies the region of the current video frame into a canvas at native resolution. */
export function grabRegion(video: HTMLVideoElement, r: Region): HTMLCanvasElement {
  const vw = video.videoWidth
  const vh = video.videoHeight
  const sx = Math.round(r.x * vw)
  const sy = Math.round(r.y * vh)
  const sw = Math.max(1, Math.round(r.w * vw))
  const sh = Math.max(1, Math.round(r.h * vh))
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  canvas.getContext('2d')!.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh)
  return canvas
}

/** JPEG data URL of a canvas, scaled down to at most `maxWidth` pixels wide. */
export function thumbnail(source: HTMLCanvasElement, maxWidth = 800): string {
  const scale = Math.min(1, maxWidth / source.width)
  const c = document.createElement('canvas')
  c.width = Math.round(source.width * scale)
  c.height = Math.round(source.height * scale)
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.85)
}

/** Small grayscale fingerprint of a region, used to notice when on-screen text changes. */
export function fingerprint(video: HTMLVideoElement, r: Region, size = 48): Uint8ClampedArray {
  const canvas = document.createElement('canvas')
  const aspect = (r.w * video.videoWidth) / Math.max(1, r.h * video.videoHeight)
  canvas.width = size
  canvas.height = Math.max(4, Math.round(size / Math.max(0.2, aspect)))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(
    video,
    r.x * video.videoWidth,
    r.y * video.videoHeight,
    r.w * video.videoWidth,
    r.h * video.videoHeight,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  const out = new Uint8ClampedArray(canvas.width * canvas.height)
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    out[j] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000
  }
  return out
}

/** Mean absolute difference between two fingerprints, 0..255. */
export function difference(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  if (a.length !== b.length) return 255
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}
