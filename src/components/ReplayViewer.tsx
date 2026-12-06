import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { RegionSelector } from './RegionSelector'
import type { Region } from '../lib/region'
import type { Segment } from '../lib/replay'
import type { SavedClip } from '../lib/clips'
import { decodeWavChannels } from '../lib/clipAudio'
import { clipFileName, renderClip } from '../lib/exportClip'
import type { AudioWindow } from '../lib/audioRecorder'

export type { AudioWindow }

export type ReplaySource =
  | { kind: 'live'; segments: Segment[]; /** Earliest time to show (the chosen replay length). */ from: number; readAudio: (from: number, to: number) => AudioWindow | null }
  | { kind: 'saved'; clip: SavedClip }

interface Props {
  source: ReplaySource
  region: Region | null
  onRegionChange: (r: Region | null) => void
  busy: boolean
  flash: number
  /** Capture text from the current frame; `at` is the frame's recording time. */
  onCapture: (video: HTMLVideoElement, audio: AudioWindow | null, at: number) => void
  onSaveClip: (range: { segments: Segment[]; inTime: number; outTime: number }, video: HTMLVideoElement) => void
  onUpdateClip: (clip: SavedClip) => void
  onDeleteClip: (id: string) => void
  onRefresh?: () => void
  onClose: () => void
}

const FRAME_MS = 1000 / 15

function fmt(ms: number) {
  const s = Math.max(0, Math.round(ms / 100) / 10)
  const m = Math.floor(s / 60)
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`
}

export function ReplayViewer(props: Props) {
  const { source, region, onRegionChange, busy, flash, onCapture, onClose } = props
  const segments = useMemo(
    () => (source.kind === 'live' ? source.segments : source.clip.segments),
    [source],
  )
  const saved = source.kind === 'saved' ? source.clip : null
  const first = Math.max(segments[0]?.start ?? 0, source.kind === 'live' ? source.from : 0)
  const last = segments[segments.length - 1]?.end ?? 0

  const videoRef = useRef<HTMLVideoElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 })
  const [videoSize, setVideoSize] = useState({ w: 16, h: 9 })
  const [time, setTime] = useState(saved ? saved.inTime : first)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [inTime, setInTime] = useState<number | null>(saved ? saved.inTime : null)
  const [outTime, setOutTime] = useState<number | null>(saved ? saved.outTime : null)
  const [title, setTitle] = useState(saved?.title ?? '')
  const current = useRef({ index: -1, token: 0 })
  const timeRef = useRef(time)
  timeRef.current = time

  const urls = useMemo(() => segments.map((s) => URL.createObjectURL(s.blob)), [segments])
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls])

  // Fit the video into the stage, keeping its aspect ratio.
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setStageSize({ w: e.contentRect.width, h: e.contentRect.height }))
    ro.observe(stageRef.current!)
    return () => ro.disconnect()
  }, [])
  const ratio = videoSize.w / videoSize.h
  const frameW = Math.min(stageSize.w, stageSize.h * ratio)

  const segmentAt = useCallback(
    (t: number) => {
      let i = 0
      for (let k = 0; k < segments.length; k++) if (segments[k].start <= t) i = k
      return i
    },
    [segments],
  )

  /** Shows the frame at recording time t (and keeps playing if `play`). */
  const seek = useCallback(
    async (t: number, play = false) => {
      const video = videoRef.current
      if (!video || segments.length === 0) return
      t = Math.min(last, Math.max(first, t))
      const token = ++current.current.token
      const i = segmentAt(t)
      if (current.current.index !== i) {
        current.current.index = i
        video.src = urls[i]
        await new Promise<void>((resolve) => {
          video.onloadeddata = () => resolve()
          video.onerror = () => resolve()
        })
        if (token !== current.current.token) return
      }
      video.currentTime = Math.max(0, (t - segments[i].start) / 1000)
      await new Promise<void>((resolve) => {
        const done = () => resolve()
        video.addEventListener('seeked', done, { once: true })
        window.setTimeout(done, 1500)
      })
      if (token !== current.current.token) return
      setTime(t)
      if (play) {
        video.playbackRate = speed
        await video.play().catch(() => {})
      }
    },
    [segments, urls, first, last, segmentAt, speed],
  )

  useEffect(() => {
    void seek(saved ? saved.inTime : first)
    // Only on open (or when the recording changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segments])

  // While playing: follow the video, and hop to the next segment where it starts.
  useEffect(() => {
    const video = videoRef.current!
    let frame = 0
    const tick = () => {
      const i = current.current.index
      if (i >= 0 && !video.paused) {
        const t = segments[i].start + video.currentTime * 1000
        setTime(t)
        const next = segments[i + 1]
        // A saved clip stops at its end mark.
        if (saved && outTime !== null && t >= outTime) video.pause()
        else if (next && t >= next.start) void seek(t, true)
      }
      frame = requestAnimationFrame(tick)
    }
    const onEnded = () => {
      const next = segments[current.current.index + 1]
      if (next) void seek(next.start, true)
    }
    const onPlay = () => setPlaying(true)
    const onPause = () => setPlaying(false)
    const onSize = () => video.videoWidth && setVideoSize({ w: video.videoWidth, h: video.videoHeight })
    video.addEventListener('ended', onEnded)
    video.addEventListener('play', onPlay)
    video.addEventListener('pause', onPause)
    video.addEventListener('loadedmetadata', onSize)
    video.addEventListener('resize', onSize)
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      video.removeEventListener('ended', onEnded)
      video.removeEventListener('play', onPlay)
      video.removeEventListener('pause', onPause)
      video.removeEventListener('loadedmetadata', onSize)
      video.removeEventListener('resize', onSize)
    }
  }, [segments, seek, saved, outTime])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed
  }, [speed])

  const togglePlay = () => {
    const v = videoRef.current!
    if (v.paused) void seek(timeRef.current >= last - 50 ? (inTime ?? first) : timeRef.current, true)
    else v.pause()
  }
  const jump = (ms: number) => {
    const v = videoRef.current!
    void seek(timeRef.current + ms, !v.paused)
  }
  const step = (dir: 1 | -1) => {
    videoRef.current!.pause()
    void seek(timeRef.current + dir * FRAME_MS)
  }

  // Audio for captures: the live recorder's buffer, or the saved clip's WAV.
  const savedAudio = useRef<AudioWindow | null>(null)
  useEffect(() => {
    savedAudio.current = null
    if (!saved?.audio) return
    void saved.audio.wav.arrayBuffer().then((buf) => {
      const { channels, rate } = decodeWavChannels(new Uint8Array(buf))
      savedAudio.current = { channels, rate, startTime: saved.audio!.startTime }
    })
  }, [saved])

  const audioAround = (at: number): AudioWindow | null => {
    const from = at - 15000
    const to = at + 6000
    if (source.kind === 'live') return source.readAudio(from, to)
    const a = savedAudio.current
    if (!a) return null
    const i0 = Math.max(0, Math.floor(((from - a.startTime) / 1000) * a.rate))
    const i1 = Math.min(a.channels[0].length, Math.ceil(((to - a.startTime) / 1000) * a.rate))
    if (i1 - i0 < a.rate * 0.2) return null
    return { channels: a.channels.map((c) => c.slice(i0, i1)), rate: a.rate, startTime: a.startTime + (i0 / a.rate) * 1000 }
  }

  const capture = () => {
    const v = videoRef.current!
    if (!v.videoWidth || busy) return
    v.pause()
    onCapture(v, audioAround(timeRef.current), timeRef.current)
  }

  const markIn = () => {
    setInTime(timeRef.current)
    if (outTime !== null && outTime <= timeRef.current) setOutTime(null)
  }
  const markOut = () => {
    setOutTime(timeRef.current)
    if (inTime !== null && inTime >= timeRef.current) setInTime(null)
  }

  const rangeIn = inTime ?? first
  const rangeOut = outTime ?? last

  // Download: render the marked part of a saved clip into one video file.
  const [exporting, setExporting] = useState<number | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const download = async () => {
    if (!saved || exporting !== null) return
    videoRef.current?.pause()
    setExportError(null)
    setExporting(0)
    const name = title.trim() || saved.title
    try {
      const blob = await renderClip({ ...saved, title: name, inTime: rangeIn, outTime: rangeOut }, setExporting)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = clipFileName(name)
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (err) {
      setExportError(`Couldn't make the video: ${(err as Error).message}`)
    } finally {
      setExporting(null)
    }
  }

  const saveClip = () => {
    const v = videoRef.current!
    if (saved) {
      props.onUpdateClip({ ...saved, title: title.trim() || saved.title, inTime: rangeIn, outTime: rangeOut })
      return
    }
    const keep = segments.filter((s) => s.end > rangeIn - 2000 && s.start < rangeOut + 2000)
    props.onSaveClip({ segments: keep, inTime: rangeIn, outTime: rangeOut }, v)
  }

  // Keyboard: space, arrows, , . (frame), Home/End, I/O (marks), C (capture), Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return
      const k = e.key
      if (k === ' ') togglePlay()
      else if (k === 'ArrowLeft') jump(-5000)
      else if (k === 'ArrowRight') jump(5000)
      else if (k === ',') step(-1)
      else if (k === '.') step(1)
      else if (k === 'Home') void seek(first)
      else if (k === 'End') void seek(last)
      else if (k.toLowerCase() === 'i') markIn()
      else if (k.toLowerCase() === 'o') markOut()
      else if (k.toLowerCase() === 'c') capture()
      else if (k === 'Escape') onClose()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Timeline scrubbing.
  const barRef = useRef<HTMLDivElement>(null)
  const scrubbing = useRef(false)
  const timeAtPointer = (e: ReactPointerEvent) => {
    const r = barRef.current!.getBoundingClientRect()
    return first + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (last - first)
  }
  const pct = (t: number) => `${((t - first) / Math.max(1, last - first)) * 100}%`

  const span = last - first

  return (
    <div className="replay">
      <div className="replay-head">
        {saved ? (
          <input className="clip-title" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Clip name" />
        ) : (
          <span className="replay-title">
            <span className="rec-dot" /> Instant replay · last {fmt(span)}
          </span>
        )}
        <div className="replay-head-actions">
          {props.onRefresh && (
            <button className="btn ghost" onClick={props.onRefresh} title="Include everything up to now">
              Jump to now
            </button>
          )}
          {saved && (
            <button
              className="btn ghost"
              onClick={() => void download()}
              disabled={exporting !== null}
              title="Save the marked part as a video file. It plays through once while recording, so it takes as long as the clip; keep this tab open."
            >
              {exporting !== null ? `Preparing video… ${Math.round(exporting * 100)}%` : 'Download video'}
            </button>
          )}
          {exportError && <span className="error-text">{exportError}</span>}
          {saved && (
            <button
              className="btn ghost danger"
              onClick={() => {
                props.onDeleteClip(saved.id)
                onClose()
              }}
            >
              Delete clip
            </button>
          )}
          <button className="btn ghost" onClick={onClose} title="Back to the live screen (Esc)">
            Close <kbd>Esc</kbd>
          </button>
        </div>
      </div>

      <div className="replay-stage" ref={stageRef}>
        <div className="frame" style={{ width: frameW, height: frameW / ratio }}>
          <video ref={videoRef} playsInline />
          <RegionSelector region={region} onChange={onRegionChange} videoSize={videoSize} busy={busy} flash={flash} />
        </div>
        {segments.length === 0 && <p className="muted center">Nothing recorded yet.</p>}
      </div>

      <div className="timeline">
        <span className="time">{fmt(time - first)}</span>
        <div
          className="bar"
          ref={barRef}
          onPointerDown={(e) => {
            scrubbing.current = true
            barRef.current!.setPointerCapture(e.pointerId)
            videoRef.current!.pause()
            void seek(timeAtPointer(e))
          }}
          onPointerMove={(e) => scrubbing.current && void seek(timeAtPointer(e))}
          onPointerUp={() => (scrubbing.current = false)}
        >
          <div className="bar-range" style={{ left: pct(rangeIn), width: `calc(${pct(rangeOut)} - ${pct(rangeIn)})` }} />
          {inTime !== null && <div className="bar-mark in" style={{ left: pct(inTime) }} />}
          {outTime !== null && <div className="bar-mark out" style={{ left: pct(outTime) }} />}
          <div className="bar-head" style={{ left: pct(time) }} />
        </div>
        <span className="time">{fmt(span)}</span>
      </div>

      <div className="replay-controls">
        <div className="group">
          <button className="icon-btn" onClick={() => void seek(first)} title="Start (Home)">⏮</button>
          <button className="icon-btn" onClick={() => jump(-5000)} title="Back 5 s (←)">−5</button>
          <button className="icon-btn" onClick={() => step(-1)} title="Previous frame (,)">‹</button>
          <button className="btn play" onClick={togglePlay} title="Play / pause (Space)">
            {playing ? '❚❚' : '▶'}
          </button>
          <button className="icon-btn" onClick={() => step(1)} title="Next frame (.)">›</button>
          <button className="icon-btn" onClick={() => jump(5000)} title="Forward 5 s (→)">+5</button>
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} title="Playback speed">
            {[0.5, 0.75, 1, 1.25].map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </div>
        <div className="group">
          <button className="btn ghost" onClick={markIn} title="Mark the start of a clip (I)">
            Start here <kbd>I</kbd>
          </button>
          <button className="btn ghost" onClick={markOut} title="Mark the end of a clip (O)">
            End here <kbd>O</kbd>
          </button>
          <span className="range-label">{fmt(rangeOut - rangeIn)}</span>
          <button className="btn" onClick={saveClip}>
            {saved ? 'Save changes' : 'Save clip'}
          </button>
        </div>
        <button className="btn primary" onClick={capture} disabled={busy}>
          {busy ? 'Reading…' : 'Capture text'} <kbd>C</kbd>
        </button>
      </div>
    </div>
  )
}
