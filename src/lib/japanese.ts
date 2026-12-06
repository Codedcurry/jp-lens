import type { IpadicFeatures, Tokenizer } from 'kuromoji'

interface KuromojiGlobal {
  builder(options: { dicPath: string }): {
    build(cb: (err: Error | null, tokenizer: Tokenizer<IpadicFeatures>) => void): void
  }
}

declare global {
  interface Window {
    kuromoji?: KuromojiGlobal
  }
}

let tokenizerPromise: Promise<Tokenizer<IpadicFeatures>> | null = null

/** Loads kuromoji (script + ~12 MB dictionary, cached by the browser after the first time). */
export function loadTokenizer(): Promise<Tokenizer<IpadicFeatures>> {
  if (tokenizerPromise) return tokenizerPromise
  const base = import.meta.env.BASE_URL
  tokenizerPromise = new Promise<KuromojiGlobal>((resolve, reject) => {
    if (window.kuromoji) return resolve(window.kuromoji)
    const script = document.createElement('script')
    script.src = `${base}vendor/kuromoji.js`
    script.onload = () => (window.kuromoji ? resolve(window.kuromoji) : reject(new Error('kuromoji failed to load')))
    script.onerror = () => reject(new Error('Could not load vendor/kuromoji.js (run npm run copy-assets)'))
    document.head.appendChild(script)
  }).then(
    (kuromoji) =>
      new Promise((resolve, reject) => {
        kuromoji.builder({ dicPath: `${base}dict` }).build((err, tokenizer) => (err ? reject(err) : resolve(tokenizer)))
      }),
  )
  tokenizerPromise.catch(() => (tokenizerPromise = null))
  return tokenizerPromise
}

/** A piece of text with an optional reading drawn above it. */
export interface RubyPart {
  text: string
  ruby?: string
}

/** One clickable word: a content word plus any attached conjugation endings. */
export interface Word {
  surface: string
  /** Reading of the whole word, in hiragana. */
  reading: string
  /** Dictionary form to look up, e.g. 食べる for 食べました. */
  lemma: string
  /** Part of speech of the head token, in Japanese (from the IPA dictionary). */
  pos: string
  parts: RubyPart[]
  /** False for punctuation and symbols. */
  clickable: boolean
}

const KANJI = /[㐀-䶿一-鿿豈-﫿々〆ヵヶ]/

export const hasKanji = (s: string) => KANJI.test(s)

export function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
}

/** Whether `next` should be merged into the word that `head` starts. */
function attaches(head: IpadicFeatures, next: IpadicFeatures, groupLength: number): boolean {
  // 勉強 + する → 勉強する, and then its endings (勉強しました), but not 勉強 + です.
  if (head.pos === '名詞' && head.pos_detail_1 === 'サ変接続') {
    if (groupLength === 1) return next.pos === '動詞' && next.basic_form === 'する'
  } else if (head.pos !== '動詞' && head.pos !== '形容詞' && head.pos !== '助動詞') {
    return false
  }
  if (next.pos === '助動詞') return true
  if (next.pos === '動詞' && (next.pos_detail_1 === '非自立' || next.pos_detail_1 === '接尾')) return true
  if (next.pos === '助詞' && next.pos_detail_1 === '接続助詞' && /^(て|で|ちゃ|じゃ)$/.test(next.surface_form)) return true
  return false
}

export function analyze(tokenizer: Tokenizer<IpadicFeatures>, text: string): Word[] {
  const tokens = tokenizer.tokenize(text)
  const words: Word[] = []
  let i = 0
  while (i < tokens.length) {
    const head = tokens[i]
    const group = [head]
    while (i + group.length < tokens.length && attaches(head, tokens[i + group.length], group.length)) {
      group.push(tokens[i + group.length])
    }
    i += group.length

    const parts = group.flatMap((t) => furigana(t.surface_form, tokenReading(t)))
    const surface = group.map((t) => t.surface_form).join('')
    const lemma = head.basic_form && head.basic_form !== '*' ? head.basic_form : head.surface_form
    words.push({
      surface,
      reading: group.map(tokenReading).join(''),
      lemma: head.pos === '名詞' && group[1]?.basic_form === 'する' ? head.surface_form + 'する' : lemma,
      pos: head.pos,
      parts,
      clickable: head.pos !== '記号' && /[^\s\p{P}\p{S}]/u.test(surface),
    })
  }
  return words
}

function tokenReading(t: IpadicFeatures): string {
  return t.reading && t.reading !== '*' ? toHiragana(t.reading) : toHiragana(t.surface_form)
}

/**
 * Splits a word into ruby parts so readings sit only over the kanji:
 * 食べる + たべる → [食|た][べる].
 */
export function furigana(surface: string, reading: string): RubyPart[] {
  if (!hasKanji(surface)) return [{ text: surface }]
  if (toHiragana(surface) === reading) return [{ text: surface }]

  // Split into alternating kanji / kana runs.
  const runs: { text: string; kanji: boolean }[] = []
  for (const ch of surface) {
    const kanji = KANJI.test(ch)
    const last = runs[runs.length - 1]
    if (last && last.kanji === kanji) last.text += ch
    else runs.push({ text: ch, kanji })
  }

  // Kana runs must match literally; kanji runs take whatever reading lies between.
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    '^' + runs.map((r) => (r.kanji ? '(.+?)' : `(${escape(toHiragana(r.text))})`)).join('') + '$',
  )
  const m = reading.match(pattern)
  if (!m) return [{ text: surface, ruby: reading }]
  return runs.map((r, idx) => (r.kanji ? { text: r.text, ruby: m[idx + 1] } : { text: r.text }))
}
