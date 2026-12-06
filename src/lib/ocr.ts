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
  const image = preprocess(source, cleanup, layout === 'vertical')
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

const JP_LETTER = /[ぁ-ゖァ-ヺ㐀-䶿一-鿿豈-﫿々〆ヵヶ]/

/**
 * Tesseract puts spaces between Japanese characters and breaks lines where the
 * screen did. Japanese doesn't use spaces, so drop whitespace next to any
 * non-ASCII character, and keep it only between Latin words.
 */
export function cleanText(raw: string): string {
  let text = raw
    .replace(/(?<=[^\x00-\x7F])\s+|\s+(?=[^\x00-\x7F])/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  // In mostly-Japanese text, stray ASCII symbols and lone Latin letters are misreads
  // (usually of furigana, outlines or speech-bubble edges), not real content.
  const letters = [...text].filter((c) => /\S/.test(c))
  const japanese = letters.filter((c) => JP_LETTER.test(c)).length
  if (japanese >= Math.max(1, letters.length * 0.5)) {
    text = text
      .replace(/[$#%@^~`|\\_=+<>*{}[\]｜§¥€£&;:"'“”‘’]/g, '')
      .replace(/(?<![A-Za-z])[A-Za-z](?![A-Za-z])/g, '')
      .replace(/!/g, '！')
      .replace(/\?/g, '？')
      .replace(/\s+/g, ' ')
      .trim()
  }
  return text
}

/**
 * Game and video text is often small, outlined, and light-on-dark; Tesseract does
 * best with large dark text on a plain light background. So: upscale, grayscale,
 * invert if the background is dark, stretch contrast, optionally binarize, and
 * erase furigana.
 */
function preprocess(src: HTMLCanvasElement, cleanup: Cleanup, vertical: boolean): HTMLCanvasElement {
  // Tesseract reads best with characters about 40–60 px tall. Guess a scale from the
  // box size, measure the actual text, and redo it bigger if the text came out small.
  const guess = Math.min(4, Math.max(1, 180 / Math.min(src.width, src.height)))
  const first = render(src, cleanup, vertical, guess)
  if (first.textSize > 0 && first.textSize < 40) {
    const scale = Math.min(4, (guess * 50) / first.textSize, 4000 / Math.max(src.width, src.height))
    if (scale > guess * 1.2) return render(src, cleanup, vertical, scale).canvas
  }
  return first.canvas
}

function render(src: HTMLCanvasElement, cleanup: Cleanup, vertical: boolean, scale: number) {
  const out = document.createElement('canvas')
  out.width = Math.round(src.width * scale)
  out.height = Math.round(src.height * scale)
  const ctx = out.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, out.width, out.height)
  if (cleanup === 'none') return { canvas: out, textSize: 0 }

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

  // Contrast stretch between the 2nd and 98th percentile. When text covers only a
  // tiny part of the box, both percentiles land on the background color, so skip
  // stretching rather than wiping out the text.
  let lo = percentile(hist, total, 0.02)
  let hi = percentile(hist, total, 0.98)
  if (hi - lo < 64) {
    lo = 0
    hi = 255
  }
  const threshold = cleanup === 'binarize' ? otsu(hist, total) : -1

  for (let i = 0, j = 0; i < d.length; i += 4, j++) {
    let g = Math.min(255, Math.max(0, ((gray[j] - lo) * 255) / (hi - lo)))
    if (threshold >= 0) g = gray[j] > threshold ? 255 : 0
    if (invert) g = 255 - g
    d[i] = d[i + 1] = d[i + 2] = g
    d[i + 3] = 255
  }
  const textSize = removeRuby(d, out.width, out.height, vertical)
  ctx.putImageData(img, 0, 0)
  return { canvas: out, textSize }
}

interface Band {
  start: number
  end: number
}

/**
 * Whites out furigana before reading. Text lines show up as bands of ink in the
 * row profile (column profile for vertical text). Furigana form much thinner
 * bands right above a line (right of a column, for vertical text); erasing them
 * stops them being read as junk like "$" or merging into the kanji they label.
 */
function removeRuby(d: Uint8ClampedArray, w: number, h: number, vertical: boolean): number {
  // "Lines" run across the text: rows for horizontal text, columns for vertical.
  const count = vertical ? w : h
  const breadth = vertical ? h : w
  const px = (line: number, k: number) => 4 * (vertical ? k * w + line : line * w + k)

  // Ink = clearly dark pixels (the image is dark text on light at this point).
  const profile = new Array<number>(count).fill(0)
  for (let line = 0; line < count; line++) {
    let ink = 0
    for (let k = 0; k < breadth; k++) if (d[px(line, k)] < 110) ink++
    profile[line] = ink
  }
  // Borders and bubble outlines running across every line add a constant amount
  // of ink; subtract that baseline so they don't glue all lines into one band.
  const baseline = [...profile].sort((a, b) => a - b)[Math.floor(count * 0.2)]
  for (let line = 0; line < count; line++) profile[line] = Math.max(0, profile[line] - baseline)
  const minInk = Math.max(1, breadth * 0.002)

  // Consecutive inked lines form bands.
  const bands: Band[] = []
  for (let line = 0; line < count; line++) {
    if (profile[line] < minInk) continue
    const last = bands[bands.length - 1]
    if (last && last.end === line - 1) last.end = line
    else bands.push({ start: line, end: line })
  }
  const size = (b: Band) => b.end - b.start + 1

  // Furigana often touch the text they label, making one band of both. Split such
  // a band at the seam, where ink nearly vanishes, on the furigana side: the top
  // part of a horizontal line, or the right part of a vertical column.
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i]
    const n = size(b)
    if (n < 12) continue
    let peak = 0
    for (let line = b.start; line <= b.end; line++) peak = Math.max(peak, profile[line])
    const from = vertical ? b.end - Math.floor(n * 0.45) : b.start + Math.ceil(n * 0.12)
    const to = vertical ? b.end - Math.ceil(n * 0.12) : b.start + Math.floor(n * 0.45)
    let seam = -1
    for (let line = from; line <= to; line++) {
      if (profile[line] < peak * 0.08 && (seam === -1 || profile[line] < profile[seam])) seam = line
    }
    if (seam === -1) continue
    bands.splice(i, 1, { start: b.start, end: seam }, { start: seam + 1, end: b.end })
    i++
  }
  if (bands.length === 0) return 0
  const main = Math.max(...bands.map(size))
  if (bands.length < 2) return main

  // A band much thinner than the main text, right before a full-size band in
  // reading order (above it / to its right), is furigana.
  const isText = (b: Band | undefined) => !!b && size(b) >= main * 0.6
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i]
    if (isText(b)) continue
    // Bands are ordered top→bottom / left→right; vertical furigana sit right of their column.
    const text = vertical ? bands[i - 1] : bands[i + 1]
    if (!text || !isText(text)) continue
    const gap = vertical ? b.start - text.end : text.start - b.end
    if (gap > main * 0.5) continue
    for (let line = b.start; line <= b.end; line++) {
      for (let k = 0; k < breadth; k++) {
        const p = px(line, k)
        d[p] = d[p + 1] = d[p + 2] = 255
      }
    }
  }
  return main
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
