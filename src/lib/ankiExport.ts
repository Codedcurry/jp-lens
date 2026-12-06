import type { IpadicFeatures, Tokenizer } from 'kuromoji'
import type { Capture } from './history'
import type { AnkiNote } from './anki'
import { ankiFurigana, buildApkg } from './anki'
import { decodeWavChannels, encodeWavChannels } from './clipAudio'
import { analyze } from './japanese'
import { translate } from './services'

/** The bytes of a data URL (the captured pictures are JPEG data URLs). */
function dataUrlBytes(url: string): Uint8Array {
  const base64 = url.slice(url.indexOf(',') + 1)
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
}

/** The voice line as its own WAV: just the trimmed part the sentence plays. */
async function trimmedVoice(c: Capture): Promise<Uint8Array | null> {
  if (!c.clip) return null
  const { channels, rate } = decodeWavChannels(new Uint8Array(await c.clip.arrayBuffer()))
  const from = Math.max(0, Math.floor((c.clipStart ?? 0) * rate))
  const to = Math.min(channels[0].length, Math.ceil((c.clipEnd ?? channels[0].length / rate) * rate))
  if (to - from < rate * 0.1) return null
  const wav = encodeWavChannels(channels.map((ch) => ch.slice(from, to)), rate)
  return new Uint8Array(await wav.arrayBuffer())
}

/**
 * Makes an Anki deck (.apkg) from sentences and downloads it. Missing translations are
 * fetched first. The SQLite engine is loaded only when exporting.
 */
export async function exportToAnki(
  captures: Capture[],
  tokenizer: Tokenizer<IpadicFeatures> | null,
  targetLang: string,
  fileLabel: string,
): Promise<void> {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm-browser.wasm?url'),
  ])
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })

  const notes: AnkiNote[] = []
  // Oldest first, so cards come up in the order they were captured.
  for (const c of [...captures].sort((a, b) => a.createdAt - b.createdAt)) {
    if (!c.text) continue
    const words = tokenizer ? analyze(tokenizer, c.text) : null
    let translation = c.translationLang === targetLang ? (c.translation ?? '') : ''
    if (!translation) translation = await translate(c.text, targetLang).catch(() => '')
    const voice = await trimmedVoice(c)
    notes.push({
      id: c.id,
      createdAt: c.createdAt,
      sentence: c.text,
      reading: words ? ankiFurigana(words.flatMap((w) => w.parts)) : c.text,
      translation,
      picture: { name: `jplens-${c.id}.jpg`, data: dataUrlBytes(c.image) },
      audio: voice ? { name: `jplens-${c.id}.wav`, data: voice } : undefined,
    })
  }

  const apkg = buildApkg('JP Lens', notes, SQL)
  const url = URL.createObjectURL(new Blob([apkg as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `jp-lens-${fileLabel}-${new Date().toISOString().slice(0, 10)}.apkg`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
