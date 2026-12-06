// Translation and dictionary lookups. Every service used here accepts requests
// straight from a browser page, so the app works as a static site (GitHub Pages).

const translations = new Map<string, Promise<string>>()

export function translate(text: string, target: string): Promise<string> {
  const key = `${target}\u0000${text}`
  let p = translations.get(key)
  if (!p) {
    p = translateGoogle(text, target).catch(() => translateMyMemory(text, target))
    translations.set(key, p)
    p.catch(() => translations.delete(key))
  }
  return p
}

async function translateGoogle(text: string, target: string): Promise<string> {
  const params = new URLSearchParams({ client: 'gtx', sl: 'ja', tl: target, dt: 't', q: text })
  const res = await fetch(`https://translate.googleapis.com/translate_a/single?${params}`)
  if (!res.ok) throw new Error(`translate: HTTP ${res.status}`)
  const data = (await res.json()) as [[string, string][]]
  return data[0].map((seg) => seg[0]).join('')
}

// Fallback with a daily quota.
async function translateMyMemory(text: string, target: string): Promise<string> {
  const params = new URLSearchParams({ q: text, langpair: `ja|${target}` })
  const res = await fetch(`https://api.mymemory.translated.net/get?${params}`)
  if (!res.ok) throw new Error(`Translation failed (HTTP ${res.status})`)
  const data = (await res.json()) as { responseData: { translatedText: string } }
  return data.responseData.translatedText
}

// ---- Dictionary (Jotoba, built on JMdict and KANJIDIC) ----

type JotobaPos = string | Record<string, unknown>

interface JotobaWord {
  reading: { kana: string; kanji?: string; furigana?: string }
  common?: boolean
  jlpt_lvl?: number
  senses: { glosses: string[]; pos: JotobaPos[]; misc?: string; language: string }[]
  pitch?: { part: string; high: boolean }[]
}

export interface KanjiInfo {
  literal: string
  meanings: string[]
  onyomi?: string[]
  kunyomi?: string[]
  jlpt?: number
  grade?: number
  stroke_count: number
}

export interface DictEntry {
  word: string
  reading: string
  common: boolean
  jlpt?: number
  senses: { glosses: string[]; pos: string[]; note?: string }[]
  pitch?: { part: string; high: boolean }[]
}

export interface LookupResult {
  entries: DictEntry[]
  kanji: KanjiInfo[]
}

/** Jotoba's gloss languages that overlap with the app's translation targets. */
const GLOSS_LANG: Record<string, string> = { de: 'German', es: 'Spanish', fr: 'French' }

const lookups = new Map<string, Promise<LookupResult>>()

export function lookup(word: string, targetLang = 'en'): Promise<LookupResult> {
  const language = GLOSS_LANG[targetLang] ?? 'English'
  const key = `${language}\u0000${word}`
  let p = lookups.get(key)
  if (!p) {
    p = (async () => {
      const res = await fetch('https://jotoba.de/api/search/words', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: word, language, no_english: false }),
      })
      if (!res.ok) throw new Error(`Dictionary lookup failed (HTTP ${res.status})`)
      const data = (await res.json()) as { words: JotobaWord[]; kanji: KanjiInfo[] }
      return {
        entries: data.words.map(toEntry),
        kanji: data.kanji.filter((k) => word.includes(k.literal)),
      }
    })()
    lookups.set(key, p)
    p.catch(() => lookups.delete(key))
  }
  return p
}

function toEntry(w: JotobaWord): DictEntry {
  return {
    word: w.reading.kanji ?? w.reading.kana,
    reading: w.reading.kana,
    common: !!w.common,
    jlpt: w.jlpt_lvl,
    pitch: w.pitch,
    senses: w.senses.map((s) => ({
      glosses: s.glosses,
      pos: s.pos.map(formatPos),
      note: s.misc ? splitCamel(s.misc) : undefined,
    })),
  }
}

/** {"Verb":"Ichidan"} → "Ichidan verb", {"Noun":"Normal"} → "noun", "Expr" → "expression". */
function formatPos(p: JotobaPos): string {
  if (typeof p === 'string') return p === 'Expr' ? 'expression' : splitCamel(p).toLowerCase()
  const [kind, detail] = Object.entries(p)[0] ?? ['', '']
  const base = splitCamel(kind).toLowerCase()
  if (typeof detail === 'string' && detail !== 'Normal') return `${splitCamel(detail)} ${base}`
  if (detail && typeof detail === 'object') {
    const [k, v] = Object.entries(detail)[0] ?? []
    return [k, typeof v === 'string' ? v : '', base].filter(Boolean).map((s) => splitCamel(String(s))).join(' ')
  }
  return base
}

function splitCamel(s: string): string {
  return s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/(\d)([A-Za-z])/g, '$1 $2')
}

/** Puts entries that exactly match the word (as written or as read) first. */
export function rankEntries(entries: DictEntry[], lemma: string, reading: string): DictEntry[] {
  const score = (e: DictEntry) =>
    (e.word === lemma ? 4 : 0) + (e.reading === reading ? 2 : 0) + (e.common ? 1 : 0)
  return entries
    .map((e, i) => ({ e, i, s: score(e) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.e)
}
