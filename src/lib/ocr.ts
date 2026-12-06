import { createWorker } from 'tesseract.js'
import type { PSM, Worker } from 'tesseract.js'
import type { Cleanup, TextLayout } from './settings'

// One worker per language model, created on first use (each downloads ~2–10 MB once,
// then the browser caches it).
const workers = new Map<string, Promise<Worker>>()

function getWorker(lang: 'jpn' | 'jpn_vert', onProgress?: (msg: string) => void) {
  let w = workers.get(lang)
  if (!w) {
    w = createWorker(lang, 1, {
      logger: (m: { status: string; progress: number }) => {
        if (m.status.startsWith('loading') || m.status.startsWith('initializing')) {
          onProgress?.(`${m.status} ${Math.round(m.progress * 100)}%`)
        }
      },
    })
    workers.set(lang, w)
    w.catch(() => workers.delete(lang))
  }
  return w
}

/** Starts downloading the default language model in the background. */
export function warmUpOcr() {
  void getWorker('jpn')
}

export interface OcrResult {
  text: string
  confidence: number
  /** The cleaned-up image that was actually read, for showing to the user. */
  image: HTMLCanvasElement
}

export async function recognize(
  source: HTMLCanvasElement,
  layout: TextLayout,
  cleanup: Cleanup,
  onProgress?: (msg: string) => void,
): Promise<OcrResult> {
  const image = preprocess(source, cleanup)
  const lang = layout === 'vertical' ? 'jpn_vert' : 'jpn'
  const worker = await getWorker(lang, onProgress)
  const psm = layout === 'vertical' ? '5' : layout === 'line' ? '7' : '6'
  await worker.setParameters({
    tessedit_pageseg_mode: psm as PSM,
    preserve_interword_spaces: '1',
    user_defined_dpi: '300',
  })
  onProgress?.('reading text…')
  const { data } = await worker.recognize(image)
  return { text: cleanText(data.text), confidence: data.confidence, image }
}

/**
 * Tesseract puts spaces between Japanese characters and breaks lines where the
 * screen did. Japanese doesn't use spaces, so drop whitespace next to any
 * non-ASCII character, and keep it only between Latin words.
 */
export function cleanText(raw: string): string {
  return raw
    .replace(/[|｜]/g, '')
    .replace(/(?<=[^\x00-\x7F])\s+|\s+(?=[^\x00-\x7F])/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Game and video text is often small, outlined, and light-on-dark; Tesseract does
 * best with large dark text on a plain light background. So: upscale, grayscale,
 * invert if the background is dark, stretch contrast, and optionally binarize.
 */
function preprocess(src: HTMLCanvasElement, cleanup: Cleanup): HTMLCanvasElement {
  // Aim for text roughly 40–60 px tall: scale small regions up, never down.
  const scale = Math.min(4, Math.max(1, 180 / Math.min(src.width, src.height)))
  const out = document.createElement('canvas')
  out.width = Math.round(src.width * scale)
  out.height = Math.round(src.height * scale)
  const ctx = out.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, out.width, out.height)
  if (cleanup === 'none') return out

  const img = ctx.getImageData(0, 0, out.width, out.height)
  const d = img.data
  const gray = new Uint8ClampedArray(d.length / 4)
  const hist = new Array<number>(256).fill(0)
  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000
    gray[j] = g
    hist[gray[j]]++
  }

  // The background is whatever most of the image is, so if the median pixel is
  // dark, the text is light on dark and gets inverted.
  const total = gray.length
  const median = percentile(hist, total, 0.5)
  const invert = median < 128

  // Contrast stretch between the 2nd and 98th percentile.
  const lo = percentile(hist, total, 0.02)
  const hi = Math.max(lo + 1, percentile(hist, total, 0.98))
  const threshold = cleanup === 'binarize' ? otsu(hist, total) : -1

  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    let g = ((gray[j] - lo) * 255) / (hi - lo)
    if (threshold >= 0) g = gray[j] > threshold ? 255 : 0
    if (invert) g = 255 - g
    d[i] = d[i + 1] = d[i + 2] = g
    d[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  return out
}

function percentile(hist: number[], total: number, p: number): number {
  let acc = 0
  for (let v = 0; v < 256; v++) {
    acc += hist[v]
    if (acc >= total * p) return v
  }
  return 255
}

function otsu(hist: number[], total: number): number {
  let sum = 0
  for (let v = 0; v < 256; v++) sum += v * hist[v]
  let sumB = 0
  let wB = 0
  let best = 0
  let threshold = 127
  for (let v = 0; v < 256; v++) {
    wB += hist[v]
    if (wB === 0) continue
    const wF = total - wB
    if (wF === 0) break
    sumB += v * hist[v]
    const mB = sumB / wB
    const mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) ** 2
    if (between > best) {
      best = between
      threshold = v
    }
  }
  return threshold
}
