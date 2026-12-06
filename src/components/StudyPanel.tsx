import { useEffect, useMemo, useRef, useState } from 'react'
import type { IpadicFeatures, Tokenizer } from 'kuromoji'
import { analyze } from '../lib/japanese'
import type { Word } from '../lib/japanese'
import type { Capture } from '../lib/history'
import { translate } from '../lib/services'
import { speak, stopSpeaking } from '../lib/speech'
import type { Settings } from '../lib/settings'
import { WordDetails } from './WordDetails'
import { Ruby } from './Ruby'

interface Props {
  capture: Capture | null
  tokenizer: Tokenizer<IpadicFeatures> | null
  settings: Settings
  updateSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void
  voices: SpeechSynthesisVoice[]
  onUpdate: (c: Capture) => void
  /** Bumped by the R / O hotkeys to replay the voice. */
  playRequest: { kind: 'tts' | 'clip'; n: number } | null
}

export function StudyPanel({ capture, tokenizer, settings, updateSetting, voices, onUpdate, playRequest }: Props) {
  const [selected, setSelected] = useState<number | null>(null)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [translationError, setTranslationError] = useState<string | null>(null)
  const [speaking, setSpeaking] = useState(false)
  const voice = voices.find((v) => v.name === settings.voiceName) ?? voices[0]

  const words = useMemo<Word[] | null>(
    () => (capture && tokenizer ? analyze(tokenizer, capture.text) : null),
    [capture, tokenizer],
  )

  // A new sentence clears the selected word and any open editor.
  useEffect(() => {
    setSelected(null)
    setEditing(false)
    setTranslationError(null)
  }, [capture?.id])

  // Translate when the sentence (or target language) has no translation yet.
  const needsTranslation =
    !!capture?.text && (!capture.translation || capture.translationLang !== settings.targetLang)
  useEffect(() => {
    if (!capture || !needsTranslation) return
    let cancelled = false
    setTranslationError(null)
    const lang = settings.targetLang
    translate(capture.text, lang).then(
      (translation) => !cancelled && onUpdate({ ...capture, translation, translationLang: lang }),
      (err: Error) => !cancelled && setTranslationError(err.message),
    )
    return () => {
      cancelled = true
    }
  }, [capture, needsTranslation, settings.targetLang, onUpdate])

  const clip = useClipPlayer(capture?.clip, settings.volume, settings.rate)

  const sayText = (text: string) => {
    setSpeaking(true)
    speak(text, { voice, volume: settings.volume, rate: settings.rate, onEnd: () => setSpeaking(false) })
  }

  // Hotkeys from the app: R replays text-to-speech, O replays the original clip.
  const lastRequest = useRef(playRequest?.n ?? 0)
  useEffect(() => {
    if (!playRequest || playRequest.n === lastRequest.current || !capture) return
    lastRequest.current = playRequest.n
    if (playRequest.kind === 'tts') sayText(capture.text)
    else clip.toggle()
  })

  if (!capture) {
    return (
      <div className="panel-empty">
        <div className="empty-kanji small" aria-hidden>
          文
        </div>
        <p>Captured sentences show up here with furigana, a translation, and a word-by-word breakdown.</p>
        <ol>
          <li>Share a screen</li>
          <li>Drag a box around the text</li>
          <li>
            Press <kbd>Capture</kbd> or <kbd>C</kbd>, or turn on <b>Auto</b> for subtitles
          </li>
        </ol>
      </div>
    )
  }

  const saveEdit = () => {
    const text = draft.trim()
    setEditing(false)
    if (text && text !== capture.text) onUpdate({ ...capture, text, translation: undefined })
  }

  const selectedWord = selected !== null && words ? words[selected] : null

  return (
    <div className="study">
      <section className="card sentence-card">
        <div className="card-head">
          <span className="eyebrow">Sentence</span>
          <div className="card-actions">
            <button
              className={`icon-btn${capture.starred ? ' on' : ''}`}
              title={capture.starred ? 'Starred (kept in history)' : 'Star to keep it'}
              onClick={() => onUpdate({ ...capture, starred: !capture.starred })}
            >
              {capture.starred ? '★' : '☆'}
            </button>
            <button
              className="icon-btn"
              title="Fix the text if it was misread"
              onClick={() => {
                setDraft(capture.text)
                setEditing(true)
              }}
            >
              ✎
            </button>
          </div>
        </div>

        {editing ? (
          <div className="edit-box">
            <textarea
              lang="ja"
              value={draft}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  saveEdit()
                }
                if (e.key === 'Escape') setEditing(false)
              }}
            />
            <div className="row">
              <button className="btn primary" onClick={saveEdit}>
                Save
              </button>
              <button className="btn ghost" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : capture.text ? (
          <p className={`jp-sentence${settings.showFurigana ? '' : ' no-furigana'}`} lang="ja">
            {words
              ? words.map((w, i) =>
                  w.clickable ? (
                    <button
                      key={i}
                      className={`word${selected === i ? ' selected' : ''}`}
                      onClick={() => setSelected(selected === i ? null : i)}
                    >
                      <Ruby parts={w.parts} />
                    </button>
                  ) : (
                    <span key={i} className="punct">
                      {w.surface}
                    </span>
                  ),
                )
              : capture.text}
          </p>
        ) : (
          <p className="muted">
            No Japanese text found. Try a tighter box around the text, or change <b>Text layout</b> / <b>Image
            cleanup</b> in Settings.
          </p>
        )}

        {capture.text && !editing && (
          <div className="translation">
            {!needsTranslation ? (
              capture.translation
            ) : translationError ? (
              <span className="error-text">{translationError}</span>
            ) : (
              <span className="shimmer">Translating…</span>
            )}
          </div>
        )}

        <div className="voice-row">
          <button
            className={`btn voice${speaking ? ' playing' : ''}`}
            onClick={() => (speaking ? (stopSpeaking(), setSpeaking(false)) : sayText(capture.text))}
            disabled={!capture.text || voices.length === 0}
            title={voices.length ? 'Read aloud (R)' : 'No Japanese voice installed'}
          >
            {speaking ? '■' : '▶'} Read aloud
          </button>
          <button
            className={`btn voice${clip.playing ? ' playing' : ''}`}
            onClick={clip.toggle}
            disabled={!capture.clip}
            title={capture.clip ? 'Play the original audio (O)' : 'No audio was shared with the screen'}
          >
            {clip.playing ? '■' : '▶'} Original voice
          </button>
        </div>
        {voices.length === 0 && (
          <p className="hint">
            No Japanese text-to-speech voice found. On Windows, add one in Settings → Time &amp; language → Speech,
            or open this app in Microsoft Edge, which has natural online voices.
          </p>
        )}

        <div className="sliders">
          <label>
            <span>Volume</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.volume}
              onChange={(e) => updateSetting('volume', Number(e.target.value))}
            />
            <output>{Math.round(settings.volume * 100)}%</output>
          </label>
          <label>
            <span>Speed</span>
            <input
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={settings.rate}
              onChange={(e) => updateSetting('rate', Number(e.target.value))}
            />
            <output>{settings.rate.toFixed(2)}×</output>
          </label>
        </div>

        <details className="source">
          <summary>Captured image · {Math.round(capture.confidence)}% confidence</summary>
          <img src={capture.image} alt="The captured screen region" />
        </details>
      </section>

      {selectedWord ? (
        <WordDetails
          word={selectedWord}
          targetLang={settings.targetLang}
          onSpeak={() => sayText(selectedWord.surface)}
          onClose={() => setSelected(null)}
        />
      ) : (
        words &&
        words.some((w) => w.clickable) && <p className="hint center">Tap any word above for its reading and meaning.</p>
      )}
    </div>
  )
}

/** Plays a stored audio clip with the shared volume and speed settings (pitch preserved). */
function useClipPlayer(blob: Blob | undefined, volume: number, rate: number) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const audio = new Audio(url)
    audio.preservesPitch = true
    audio.onended = audio.onpause = () => setPlaying(false)
    audio.onplay = () => setPlaying(true)
    audioRef.current = audio
    return () => {
      audio.pause()
      URL.revokeObjectURL(url)
      audioRef.current = null
      setPlaying(false)
    }
  }, [blob])

  useEffect(() => {
    if (!audioRef.current) return
    audioRef.current.volume = volume
    audioRef.current.playbackRate = rate
  }, [volume, rate, blob])

  return {
    playing,
    toggle: () => {
      const a = audioRef.current
      if (!a) return
      if (!a.paused) return a.pause()
      a.currentTime = 0
      a.volume = volume
      a.playbackRate = rate
      void a.play()
    },
  }
}
