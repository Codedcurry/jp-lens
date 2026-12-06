import { useCallback, useEffect, useRef, useState } from 'react'
import type { IpadicFeatures, Tokenizer } from 'kuromoji'
import { ScreenStage } from './components/ScreenStage'
import { StudyPanel } from './components/StudyPanel'
import { HistoryPanel } from './components/HistoryPanel'
import { SettingsPanel } from './components/SettingsPanel'
import { ReplayViewer } from './components/ReplayViewer'
import type { AudioWindow, ReplaySource } from './components/ReplayViewer'
import { AudioRecorder, CLIP_RATE } from './lib/audioRecorder'
import { encodeWav, findUtterance, isSilent } from './lib/clipAudio'
import { deleteClip, loadClips, saveClip } from './lib/clips'
import type { SavedClip } from './lib/clips'
import { deleteCapture, loadCaptures, saveCapture } from './lib/history'
import type { Capture } from './lib/history'
import { loadTokenizer } from './lib/japanese'
import { recognize, warmUpOcr } from './lib/ocr'
import type { OcrResult } from './lib/ocr'
import { FULL_REGION, difference, fingerprint, grabRegion, thumbnail } from './lib/region'
import type { Region } from './lib/region'
import { ReplayBuffer } from './lib/replay'
import type { Segment } from './lib/replay'
import { usePersistentState, useSettings } from './lib/settings'
import { useJapaneseVoices } from './lib/speech'

type Tab = 'study' | 'history' | 'settings'

/** Voice clip for a capture: the stored audio plus the auto-picked spoken line in it. */
function voiceClip(audio: AudioWindow | null, atSec: number, maxSec: number): Partial<Capture> {
  if (!audio || isSilent(audio.samples, audio.rate)) return {}
  const line = findUtterance(audio.samples, audio.rate, atSec, maxSec)
  return {
    clip: encodeWav(audio.samples, audio.rate),
    clipStart: line?.start,
    clipEnd: line?.end,
  }
}

export default function App() {
  const [settings, updateSetting] = useSettings()
  const voices = useJapaneseVoices()
  const videoRef = useRef<HTMLVideoElement>(null)
  const recorderRef = useRef<AudioRecorder | null>(null)
  const replayRef = useRef<ReplayBuffer | null>(null)

  const [stream, setStream] = useState<MediaStream | null>(null)
  const [hasAudio, setHasAudio] = useState(false)
  const [region, setRegion] = usePersistentState<Region | null>('jp-lens:region', null)
  const [captures, setCaptures] = useState<Capture[]>([])
  const [clips, setClips] = useState<SavedClip[]>([])
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('study')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [tokenizer, setTokenizer] = useState<Tokenizer<IpadicFeatures> | null>(null)
  const [flash, setFlash] = useState(0)
  const [playRequest, setPlayRequest] = useState<{ kind: 'tts' | 'clip'; n: number } | null>(null)
  const [replay, setReplay] = useState<ReplaySource | null>(null)
  const [hasReplay, setHasReplay] = useState(false)

  const busyRef = useRef(false)
  const current = captures.find((c) => c.id === currentId) ?? null

  // ---- Startup: load saved history and the word-splitting dictionary ----
  useEffect(() => {
    loadCaptures().then((list) => {
      setCaptures(list)
      if (list[0]) setCurrentId(list[0].id)
    })
    loadClips().then(setClips)
    loadTokenizer().then(setTokenizer, (err: Error) => setError(`Dictionary failed to load: ${err.message}`))
  }, [])

  useEffect(() => {
    if (!notice) return
    const t = window.setTimeout(() => setNotice(null), 2500)
    return () => clearTimeout(t)
  }, [notice])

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
    // Recording stops, but what was recorded stays available for replay.
    replayRef.current?.stop()
    recorderRef.current?.stop()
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
      replayRef.current?.stop()
      replayRef.current = null
      setReplay(null)
      s.getVideoTracks()[0].addEventListener('ended', stopShare)
      setStream(s)
      warmUpOcr()
      if (settings.replayMinutes > 0) {
        replayRef.current = new ReplayBuffer(s, settings.replayMinutes)
        replayRef.current.start()
        setHasReplay(true)
      } else setHasReplay(false)
      const audio = s.getAudioTracks()
      setHasAudio(audio.length > 0)
      if (audio.length > 0) {
        // Keep enough audio to cover the replay window.
        const seconds = Math.max(60, settings.replayMinutes * 60 + 30)
        recorderRef.current = await AudioRecorder.start(new MediaStream(audio), seconds)
      }
    } catch (err) {
      if ((err as Error).name !== 'NotAllowedError') setError(`Couldn't start sharing: ${(err as Error).message}`)
    }
  }, [stream, stopShare, settings.replayMinutes])

  useEffect(() => replayRef.current?.setKeepMinutes(settings.replayMinutes || 0.5), [settings.replayMinutes])

  const readAudio = useCallback((from: number, to: number): AudioWindow | null => {
    const r = recorderRef.current?.read(from, to)
    return r ? { samples: r.samples, rate: CLIP_RATE, startTime: r.startTime } : null
  }, [])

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

  const makeCapture = (result: OcrResult, source: HTMLCanvasElement, voice: Partial<Capture> = {}): Capture => ({
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    text: result.text,
    confidence: result.confidence,
    image: thumbnail(source),
    ...voice,
  })

  /** Reads the region of a video frame and adds it as a new sentence. */
  const captureFrom = useCallback(
    async (video: HTMLVideoElement, voice: () => Partial<Capture>) => {
      if (!video.videoWidth || busyRef.current) return
      const clipInfo = voice()
      const canvas = grabRegion(video, region ?? FULL_REGION)
      setFlash((f) => f + 1)
      const result = await readRegion(canvas)
      if (!result) return
      const c = makeCapture(result, canvas, clipInfo)
      upsert(c)
      setCurrentId(c.id)
      setTab('study')
    },
    [region, readRegion, upsert],
  )

  // Live capture: the voice line is the last thing said before pressing Capture.
  const captureNow = useCallback(async () => {
    const video = videoRef.current
    if (!stream || !video) return
    await captureFrom(video, () => {
      const now = performance.now()
      const audio = readAudio(now - (settings.clipSeconds + 6) * 1000, now)
      return voiceClip(audio, audio ? audio.samples.length / audio.rate : 0, settings.clipSeconds)
    })
  }, [stream, captureFrom, readAudio, settings.clipSeconds])

  // Replay capture: the voice line playing at (or just before) that moment of the replay.
  const captureReplay = useCallback(
    (video: HTMLVideoElement, audio: AudioWindow | null, at: number) =>
      void captureFrom(video, () => voiceClip(audio, audio ? (at - audio.startTime) / 1000 : 0, settings.clipSeconds)),
    [captureFrom, settings.clipSeconds],
  )

  // ---- Replay and saved clips ----
  const openReplay = useCallback(async () => {
    const buffer = replayRef.current
    if (!buffer) return
    const segments = await buffer.snapshot()
    if (segments.length === 0) {
      setNotice('Nothing recorded yet. Give it a few seconds.')
      return
    }
    setReplay({ kind: 'live', segments, readAudio })
  }, [readAudio])

  const saveNewClip = useCallback(
    async (range: { segments: Segment[]; inTime: number; outTime: number }, video: HTMLVideoElement) => {
      if (range.segments.length === 0) return
      const from = range.segments[0].start
      const to = range.segments[range.segments.length - 1].end
      const audio = readAudio(from, to)
      const clip: SavedClip = {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        title: `Clip · ${new Date().toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`,
        segments: range.segments,
        inTime: range.inTime,
        outTime: range.outTime,
        audio: audio ? { wav: encodeWav(audio.samples, audio.rate), startTime: audio.startTime } : undefined,
        thumbnail: video.videoWidth ? thumbnail(grabRegion(video, FULL_REGION), 320) : '',
      }
      await saveClip(clip)
      setClips((list) => [clip, ...list])
      setNotice('Clip saved. Find it in History → Clips.')
    },
    [readAudio],
  )

  const updateClip = useCallback(async (clip: SavedClip) => {
    await saveClip(clip)
    setClips((list) => list.map((c) => (c.id === clip.id ? clip : c)))
    setReplay((r) => (r?.kind === 'saved' && r.clip.id === clip.id ? { kind: 'saved', clip } : r))
    setNotice('Clip updated.')
  }, [])

  const removeClip = useCallback((id: string) => {
    setClips((list) => list.filter((c) => c.id !== id))
    void deleteClip(id)
  }, [])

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
      if (!a.pendingClip) return
      const { id, from, timer } = a.pendingClip
      clearTimeout(timer)
      a.pendingClip = null
      const end = Math.min(to ?? performance.now(), from + settings.clipSeconds * 1000)
      const audio = readAudio(from, end)
      if (audio && !isSilent(audio.samples, audio.rate)) patch(id, { clip: encodeWav(audio.samples, audio.rate) })
    },
    [patch, readAudio, settings.clipSeconds],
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
      // The change happened at some point during the last interval.
      const changedAt = performance.now() - settings.autoInterval * 1000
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
      if (recorderRef.current) {
        a.pendingClip = {
          id: c.id,
          from: changedAt - 300,
          timer: window.setTimeout(() => finishClip(), settings.clipSeconds * 1000),
        }
      }
    }
    const timer = window.setInterval(() => void tick(), settings.autoInterval * 1000)
    return () => {
      clearInterval(timer)
      finishClip()
    }
  }, [settings.autoCapture, settings.autoInterval, settings.clipSeconds, stream, region, readRegion, upsert, patch, finishClip])

  // ---- Keyboard shortcuts (the replay viewer has its own while open) ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 'r') setPlayRequest((p) => ({ kind: 'tts', n: (p?.n ?? 0) + 1 }))
      else if (replay) return
      else if (k === 'c') void captureNow()
      else if (k === 'o') setPlayRequest((p) => ({ kind: 'clip', n: (p?.n ?? 0) + 1 }))
      else if (k === 'escape' && stream) setRegion(null)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [captureNow, stream, setRegion, replay])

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
            </>
          ) : (
            <button className="btn primary" onClick={startShare}>
              Share a screen
            </button>
          )}
          {hasReplay && (
            <button
              className={`btn replay-btn${replay?.kind === 'live' ? ' on' : ''}`}
              onClick={() => (replay ? setReplay(null) : void openReplay())}
              title={`Watch the last ${settings.replayMinutes} minutes again, capture text from any moment, and save clips`}
            >
              <span className="rec-dot" /> Replay
            </button>
          )}
          {stream && !replay && (
            <button className="btn primary" onClick={() => void captureNow()} disabled={busy}>
              {busy ? 'Reading…' : 'Capture'} <kbd>C</kbd>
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
      {notice && !error && <div className="toast info">{notice}</div>}

      <main className="main">
        {replay ? (
          <ReplayViewer
            source={replay}
            region={region}
            onRegionChange={setRegion}
            busy={busy}
            flash={flash}
            onCapture={captureReplay}
            onSaveClip={(range, video) => void saveNewClip(range, video)}
            onUpdateClip={(c) => void updateClip(c)}
            onDeleteClip={removeClip}
            onRefresh={replay.kind === 'live' ? () => void openReplay() : undefined}
            onClose={() => setReplay(null)}
          />
        ) : (
          <ScreenStage
            videoRef={videoRef}
            stream={stream}
            region={region}
            onRegionChange={setRegion}
            onShare={startShare}
            busy={busy}
            flash={flash}
          />
        )}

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
                clips={clips}
                currentId={currentId}
                onOpen={(c) => {
                  setCurrentId(c.id)
                  setTab('study')
                }}
                onDelete={remove}
                onToggleStar={(c) => patch(c.id, { starred: !c.starred })}
                onOpenClip={(clip) => setReplay({ kind: 'saved', clip })}
                onDeleteClip={removeClip}
              />
            )}
            {tab === 'settings' && <SettingsPanel settings={settings} update={updateSetting} voices={voices} />}
          </div>
          <footer className="shortcuts">
            {replay ? (
              <>
                <kbd>Space</kbd> play <kbd>←</kbd>
                <kbd>→</kbd> 5 s <kbd>,</kbd>
                <kbd>.</kbd> frame <kbd>I</kbd>
                <kbd>O</kbd> mark <kbd>C</kbd> capture
              </>
            ) : (
              <>
                <kbd>C</kbd> capture <kbd>R</kbd> read aloud <kbd>O</kbd> original voice <kbd>Esc</kbd> clear box
              </>
            )}
          </footer>
        </aside>
      </main>
    </div>
  )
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
