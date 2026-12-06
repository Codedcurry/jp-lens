import { useEffect, useState } from 'react'
import type { Word } from '../lib/japanese'
import { furigana, hasKanji } from '../lib/japanese'
import { lookup, rankEntries } from '../lib/services'
import type { DictEntry, LookupResult } from '../lib/services'
import { Ruby } from './Ruby'

const POS: Record<string, string> = {
  名詞: 'noun',
  動詞: 'verb',
  形容詞: 'i-adjective',
  形容動詞: 'na-adjective',
  副詞: 'adverb',
  助詞: 'particle',
  助動詞: 'auxiliary',
  連体詞: 'pre-noun adjectival',
  接続詞: 'conjunction',
  感動詞: 'interjection',
  接頭詞: 'prefix',
  フィラー: 'filler',
}

interface Props {
  word: Word
  targetLang: string
  onSpeak: () => void
  onClose: () => void
}

export function WordDetails({ word, targetLang, onSpeak, onClose }: Props) {
  const [result, setResult] = useState<LookupResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setResult(null)
    setError(null)
    const lookUp = async () => {
      let found = await lookup(word.lemma, targetLang)
      // Some conjugated or rare forms only match by their surface text.
      if (found.entries.length === 0 && word.surface !== word.lemma) found = await lookup(word.surface, targetLang)
      return { ...found, entries: rankEntries(found.entries, word.lemma, word.reading).slice(0, 3) }
    }
    lookUp().then(
      (r) => !cancelled && setResult(r),
      (err: Error) => !cancelled && setError(err.message),
    )
    return () => {
      cancelled = true
    }
  }, [word.lemma, word.surface, word.reading, targetLang])

  const inflected = word.lemma !== word.surface

  return (
    <section className="card word-card">
      <div className="card-head">
        <span className="eyebrow">Word · {POS[word.pos] ?? word.pos}</span>
        <div className="card-actions">
          <button className="icon-btn" title="Say this word" onClick={onSpeak}>
            🔊
          </button>
          <button className="icon-btn" title="Close" onClick={onClose}>
            ✕
          </button>
        </div>
      </div>

      <div className="word-head" lang="ja">
        <span className="word-big">
          <Ruby parts={word.parts} />
        </span>
        <div className="word-readings">
          <span className="reading">{word.reading}</span>
          {inflected && (
            <span className="lemma">
              dictionary form <b lang="ja">{word.lemma}</b>
            </span>
          )}
        </div>
      </div>

      {error && <p className="error-text">{error}</p>}
      {!result && !error && (
        <div className="skeleton">
          <div />
          <div />
          <div />
        </div>
      )}
      {result && result.entries.length === 0 && <p className="muted">No dictionary entry found for {word.lemma}.</p>}
      {result?.entries.map((e, i) => <Entry key={`${e.word}-${e.reading}-${i}`} entry={e} />)}

      {result && result.kanji.length > 0 && (
        <div className="kanji-list">
          <span className="eyebrow">Kanji</span>
          {result.kanji.map((k) => (
            <div key={k.literal} className="kanji-row">
              <span className="kanji-char" lang="ja">
                {k.literal}
              </span>
              <div>
                <div className="kanji-meaning">{k.meanings.slice(0, 4).join(', ')}</div>
                <div className="kanji-readings" lang="ja">
                  {k.onyomi?.length ? <span>音 {k.onyomi.join('・')}</span> : null}
                  {k.kunyomi?.length ? <span>訓 {k.kunyomi.join('・')}</span> : null}
                </div>
                <div className="kanji-meta">
                  {k.stroke_count} strokes{k.jlpt ? ` · JLPT N${k.jlpt}` : ''}
                  {k.grade ? ` · grade ${k.grade}` : ''}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="links">
        <a href={`https://jotoba.de/search/0/${encodeURIComponent(word.lemma)}`} target="_blank" rel="noreferrer">
          Jotoba ↗
        </a>
        <a href={`https://jisho.org/search/${encodeURIComponent(word.lemma)}`} target="_blank" rel="noreferrer">
          Jisho ↗
        </a>
      </div>
    </section>
  )
}

function Entry({ entry }: { entry: DictEntry }) {
  return (
    <div className="entry">
      <div className="entry-head" lang="ja">
        <span className="entry-word">
          {hasKanji(entry.word) ? <Ruby parts={furigana(entry.word, entry.reading)} /> : entry.word}
        </span>
        {entry.common && <span className="badge common">common</span>}
        {entry.jlpt && <span className="badge jlpt">JLPT N{entry.jlpt}</span>}
      </div>
      {entry.pitch && entry.pitch.length > 1 && (
        <div className="pitch" lang="ja" title="Pitch accent: a line above means high pitch">
          {entry.pitch.map((p, i) => (
            <span
              key={i}
              className={`${p.high ? 'high' : 'low'}${entry.pitch![i + 1] && entry.pitch![i + 1].high !== p.high ? ' drop' : ''}`}
            >
              {p.part}
            </span>
          ))}
        </div>
      )}
      <ol className="senses">
        {entry.senses.slice(0, 5).map((s, i) => (
          <li key={i}>
            {s.pos.length > 0 && <span className="sense-pos">{s.pos.join(', ')}</span>}
            {s.glosses.join('; ')}
            {s.note && <span className="sense-tags"> · {s.note}</span>}
          </li>
        ))}
      </ol>
    </div>
  )
}
