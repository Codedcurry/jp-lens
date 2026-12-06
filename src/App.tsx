import { useCallback, useEffect, useRef, useState } from 'react'
import type { IpadicFeatures, Tokenizer } from 'kuromoji'
import { ScreenStage } from './components/ScreenStage'
import { StudyPanel } from './components/StudyPanel'
import { HistoryPanel } from './components/HistoryPanel'
import { SettingsPanel } from './components/SettingsPanel'
import { AudioRecorder } from './lib/audioRecorder'
import { deleteCapture, loadCaptures, saveCapture } from './lib/history'
import type { Capture } from './lib/history'
import { loadTokenizer } from './lib/japanese'
import { recognize, warmUpOcr } from './lib/ocr'
import type { OcrResult } from './lib/ocr'
import { FULL_REGION, difference, fingerprint, grabRegion } from './lib/region'
import type { Region } from './lib/region'
import { usePersistentState, useSettings } from './lib/settings'
import { useJapaneseVoices } from './lib/speech'

type Tab = 'study' | 'history' | 'settings'

export default function App() {
  const [settings, updateSetting] = useSettings()
  const voices = useJapaneseVoices()
  const videoRef = useRef<HTMLVideoElement>(null)
  const recorderRef = useRef<AudioRecorder | null>(null)

  const [stream, setStream] = useState<MediaStream | null>(null)
  const [hasAudio, setHasAudio] = useState(false)
  const [region, setRegion] = usePersistentState<Region | null>('jp-lens:region', null)
  const [captures, setCaptures] = useState<Capture[]>([])
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('study')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tokenizer, setTokenizer] = useState<Tokenizer<IpadicFeatures> | null>(null)
  const [flash, setFlash] = useState(0)
  const [playRequest, setPlayRequest] = useState<{ kind: 'tts' | 'clip'; n: number } | null>(null)

  const busyRef = useRef(false)
  const current = captures.find((c) => c.id === currentId) ?? null

  // ---- Startup: load saved history and the word-splitting dictionary ----
  useEffect(() => {
    loadCaptures().then((list) => {
      setCaptures(list)
      if (list[0]) setCurrentId(list[0].id)
    })
    loadTokenizer().then(setTokenizer, (err: Error) => setError(`Dictionary failed to load: ${err.message}`))
  }, [])

  // ---- Updating captures (state + IndexedDB) ----
  const upsert = useCallback((c: Capture) => {
    setCaptures((list) => {
      const i = list.findIndex((x) => x.id === c.id)
      if (i === -1) return [c, ...list]
      const next = [...list]
      next[i] = c
      return next
    })
    void saveCapture(c)
  }, [])

  /** Applies a change to whatever the latest stored version of a capture is. */
  const patch = useCallback((id: string, change: Partial<Capture>) => {
    setCaptures((list) =>
      list.map((c) => {
        if (c.id !== id) return c
        const next = { ...c, ...change }
        void saveCapture(next)
        return next
      }),
    )
  }, [])

  const remove = useCallback((id: string) => {
    setCaptures((list) => list.filter((c) => c.id !== id))
    setCurrentId((cur) => (cur === id ? null : cur))
    void deleteCapture(id)
  }, [])

  // ---- Screen sharing ----
  const stopShare = useCallback(() => {
    setStream((s) => {
      s?.getTracks().forEach((t) => t.stop())
      return null
    })
    recorderRef.current?.stop()
    recorderRef.current = null
    setHasAudio(false)
    updateSetting('autoCapture', false)
  }, [updateSetting])

  const startShare = useCallback(async () => {
    setError(null)
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15 } },
        // Chrome-specific hints: offer tab/system audio, and don't play it twice.
        audio: { suppressLocalAudioPlayback: false } as MediaTrackConstraints,
        systemAudio: 'include',
      } as DisplayMediaStreamOptions)
      stream?.getTracks().forEach((t) => t.stop())
      recorderRef.current?.stop()
      recorderRef.current = null
      s.getVideoTracks()[0].addEventListener('ended', stopShare)
      setStream(s)
      warmUpOcr()
      const audio = s.getAudioTracks()
      setHasAudio(audio.length > 0)
      if (audio.length > 0) {
        recorderRef.current = await AudioRecorder.start(new MediaStream(audio))
      }
    } catch (err) {
      if ((err as Error).name !== 'NotAllowedError') setError(`Couldn't start sharing: ${(err as Error).message}`)
    }
  }, [stream, stopShare])

  // ---- Capturing ----
  const readRegion = useCallback(
    async (canvas: HTMLCanvasElement): Promise<OcrResult | null> => {
      busyRef.current = true
      setBusy(true)
      try {
        return await recognize(canvas, settings.textLayout, settings.cleanup, setStatus)
      } catch (err) {
        setError(`Couldn't read the text: ${(err as Error).message}`)
        return null
      } finally {
        busyRef.current = false
        setBusy(false)
        setStatus(null)
      }
    },
    [settings.textLayout, settings.cleanup],
  )

  const makeCapture = (result: OcrResult, source: HTMLCanvasElement, clip?: Blob | null): Capture => ({
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    text: result.text,
    confidence: result.confidence,
    image: thumbnail(source),
    clip: clip ?? undefined,
  })

  const captureNow = useCallback(async () => {
    const video = videoRef.current
    if (!stream || !video?.videoWidth || busyRef.current) return
    const rec = recorderRef.current
    const end = rec?.now() ?? 0
    const clip = rec?.extract(end - settings.clipSeconds * rec.sampleRate, end)
    const canvas = grabRegion(video, region ?? FULL_REGION)
    setFlash((f) => f + 1)
    const result = await readRegion(canvas)
    if (!result) return
    const c = makeCapture(result, canvas, clip)
    upsert(c)
    setCurrentId(c.id)
    setTab('study')
  }, [stream, region, settings.clipSeconds, readRegion, upsert])

  // ---- Auto-capture: re-read the region when it changes; new text = new sentence ----
  const auto = useRef({
    lastFp: null as Uint8ClampedArray | null,
    lastText: '',
    lastId: null as string | null,
    pendingClip: null as { id: string; from: number; timer: number } | null,
  })

  const finishClip = useCallback(
    (to?: number) => {
      const a = auto.current
      const rec = recorderRef.current
      if (!a.pendingClip || !rec) return
      const { id, from, timer } = a.pendingClip
      clearTimeout(timer)
      a.pendingClip = null
      const end = Math.min(to ?? rec.now(), from + settings.clipSeconds * rec.sampleRate)
      const clip = rec.extract(from, end)
      if (clip) patch(id, { clip })
    },
    [patch, settings.clipSeconds],
  )

  useEffect(() => {
    if (!settings.autoCapture || !stream) return
    const a = auto.current
    a.lastFp = null
    a.lastText = ''
    const tick = async () => {
      const video = videoRef.current
      if (busyRef.current || !video?.videoWidth) return
      const r = region ?? FULL_REGION
      const fp = fingerprint(video, r)
      if (a.lastFp && difference(fp, a.lastFp) < 1.5) return // nothing moved since the last read
      a.lastFp = fp
      const rec = recorderRef.current
      // The change happened at some point during the last interval.
      const changedAt = rec ? rec.now() - settings.autoInterval * rec.sampleRate : 0
      if (isBlank(fp)) {
        finishClip(changedAt)
        a.lastText = ''
        return
      }
      const canvas = grabRegion(video, r)
      const result = await readRegion(canvas)
      if (!result || !/[぀-ヿ㐀-鿿]/.test(result.text)) return
      const same = similarity(result.text, a.lastText)
      if (same > 0.85 || (a.lastText && result.text.startsWith(a.lastText))) {
        // Same line, or the same line still being typed out: refresh it instead of adding a new one.
        if (a.lastId && result.text.length > a.lastText.length) {
          patch(a.lastId, { text: result.text, translation: undefined, confidence: result.confidence, image: thumbnail(canvas) })
          a.lastText = result.text
        }
        return
      }
      finishClip(changedAt)
      const c = makeCapture(result, canvas)
      upsert(c)
      setCurrentId(c.id)
      setFlash((f) => f + 1)
      a.lastText = result.text
      a.lastId = c.id
      if (rec) {
        const from = changedAt - 0.3 * rec.sampleRate
        a.pendingClip = { id: c.id, from, timer: window.setTimeout(() => finishClip(), settings.clipSeconds * 1000) }
      }
    }
    const timer = window.setInterval(() => void tick(), settings.autoInterval * 1000)
    return () => {
      clearInterval(timer)
      finishClip()
    }
  }, [settings.autoCapture, settings.autoInterval, settings.clipSeconds, stream, region, readRegion, upsert, patch, finishClip])

  // ---- Keyboard shortcuts ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'c') void captureNow()
      else if (k === 'r') setPlayRequest((p) => ({ kind: 'tts', n: (p?.n ?? 0) + 1 }))
      else if (k === 'o') setPlayRequest((p) => ({ kind: 'clip', n: (p?.n ?? 0) + 1 }))
      else if (k === 'escape' && stream) setRegion(null)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [captureNow, stream, setRegion])

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" lang="ja">
            見
          </span>
          <span className="brand-name">
            JP Lens <small lang="ja">日本語レンズ</small>
          </span>
        </div>

        <div className="toolbar">
          {stream ? (
            <>
              <button className="btn ghost" onClick={startShare} title="Pick a different screen, window or tab">
                Switch source
              </button>
              <button className="btn ghost" onClick={stopShare}>
                Stop sharing
              </button>
              <span className="divider" />
              <button className="btn ghost" onClick={() => setRegion(FULL_REGION)} title="Read the whole screen">
                Whole screen
              </button>
              <button className="btn ghost" onClick={() => setRegion(null)} disabled={!region} title="Clear selection (Esc)">
                Clear box
              </button>
              <span className="divider" />
              <label className={`toggle${settings.autoCapture ? ' on' : ''}`} title="Re-read the box whenever its text changes">
                <input
                  type="checkbox"
                  checked={settings.autoCapture}
                  onChange={(e) => updateSetting('autoCapture', e.target.checked)}
                />
                <span className="toggle-track" />
                Auto
              </label>
              <button className="btn primary" onClick={() => void captureNow()} disabled={busy}>
                {busy ? 'Reading…' : 'Capture'} <kbd>C</kbd>
              </button>
            </>
          ) : (
            <button className="btn primary" onClick={startShare}>
              Share a screen
            </button>
          )}
        </div>

        <div className="status">
          {stream && (
            <span className={`pill${hasAudio ? ' ok' : ''}`} title={hasAudio ? 'Original voice clips will be saved' : 'Share a tab or the entire screen with audio to keep voice clips'}>
              {hasAudio ? '● audio' : '○ no audio'}
            </span>
          )}
          {!tokenizer && !error && <span className="pill">loading dictionary…</span>}
          {status && <span className="pill">{status}</span>}
        </div>
      </header>

      {error && (
        <div className="toast" role="alert">
          {error}
          <button className="icon-btn" onClick={() => setError(null)} title="Dismiss">
            ✕
          </button>
        </div>
      )}

      <main className="main">
        <ScreenStage
          videoRef={videoRef}
          stream={stream}
          region={region}
          onRegionChange={setRegion}
          onShare={startShare}
          busy={busy}
          flash={flash}
        />

        <aside className="side">
          <nav className="tabs">
            {(['study', 'history', 'settings'] as const).map((t) => (
              <button key={t} className={tab === t ? 'active' : undefined} onClick={() => setTab(t)}>
                {t === 'study' ? 'Study' : t === 'history' ? `History${captures.length ? ` · ${captures.length}` : ''}` : 'Settings'}
              </button>
            ))}
          </nav>
          <div className="side-body">
            {tab === 'study' && (
              <StudyPanel
                capture={current}
                tokenizer={tokenizer}
                settings={settings}
                updateSetting={updateSetting}
                voices={voices}
                onUpdate={upsert}
                playRequest={playRequest}
              />
            )}
            {tab === 'history' && (
              <HistoryPanel
                captures={captures}
                currentId={currentId}
                onOpen={(c) => {
                  setCurrentId(c.id)
                  setTab('study')
                }}
                onDelete={remove}
                onToggleStar={(c) => patch(c.id, { starred: !c.starred })}
              />
            )}
            {tab === 'settings' && <SettingsPanel settings={settings} update={updateSetting} voices={voices} />}
          </div>
          <footer className="shortcuts">
            <kbd>C</kbd> capture <kbd>R</kbd> read aloud <kbd>O</kbd> original voice <kbd>Esc</kbd> clear box
          </footer>
        </aside>
      </main>
    </div>
  )
}

function thumbnail(source: HTMLCanvasElement): string {
  const scale = Math.min(1, 800 / source.width)
  const c = document.createElement('canvas')
  c.width = Math.round(source.width * scale)
  c.height = Math.round(source.height * scale)
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.85)
}

/** True when the region is a flat color, i.e. no text is showing. */
function isBlank(fp: Uint8ClampedArray): boolean {
  let sum = 0
  for (const v of fp) sum += v
  const mean = sum / fp.length
  let variance = 0
  for (const v of fp) variance += (v - mean) ** 2
  return Math.sqrt(variance / fp.length) < 4
}

/** Rough text similarity (0..1) using shared character pairs. */
function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const pairs = (s: string) => {
    const m = new Map<string, number>()
    for (let i = 0; i < s.length - 1; i++) {
      const p = s.slice(i, i + 2)
      m.set(p, (m.get(p) ?? 0) + 1)
    }
    return m
  }
  const pa = pairs(a)
  const pb = pairs(b)
  let shared = 0
  for (const [p, n] of pa) shared += Math.min(n, pb.get(p) ?? 0)
  return (2 * shared) / (a.length - 1 + b.length - 1)
}
