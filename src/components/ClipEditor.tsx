import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { decodeWav, findUtterance, waveformPeaks } from '../lib/clipAudio'
import { useClipPlayer } from '../lib/useClipPlayer'

interface Props {
  clip: Blob
  start?: number
  end?: number
  volume: number
  rate: number
  maxSeconds: number
  onChange: (start: number, end: number) => void
  onClose: () => void
}

const fmt = (s: number) => `${s.toFixed(2)}s`

/** Waveform of a voice clip with draggable start/end handles. */
export function ClipEditor({ clip, start, end, volume, rate, maxSeconds, onChange, onClose }: Props) {
  const [audio, setAudio] = useState<{ samples: Float32Array; rate: number } | null>(null)
  const [sel, setSel] = useState<{ start: number; end: number } | null>(null)
  const [width, setWidth] = useState(360)
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dragRef = useRef<'start' | 'end' | null>(null)
  const duration = audio ? audio.samples.length / audio.rate : 0

  useEffect(() => {
    let cancelled = false
    clip.arrayBuffer().then((buf) => {
      if (cancelled) return
      const decoded = decodeWav(new Uint8Array(buf))
      const total = decoded.samples.length / decoded.rate
      setAudio(decoded)
      setSel({ start: start ?? 0, end: Math.min(end ?? total, total) })
    })
    return () => {
      cancelled = true
    }
    // Only when the clip itself changes; start/end are edited locally.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(200, Math.floor(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const player = useClipPlayer(clip, volume, rate, sel?.start ?? 0, sel?.end)

  // Draw the waveform: brighter inside the selection, with a playhead while playing.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !audio || !sel) return
    const dpr = window.devicePixelRatio || 1
    const h = 76
    canvas.width = width * dpr
    canvas.height = h * dpr
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, width, h)
    const x = (t: number) => (t / duration) * width
    ctx.fillStyle = 'rgba(255, 106, 85, 0.12)'
    ctx.fillRect(x(sel.start), 0, x(sel.end) - x(sel.start), h)
    const bars = Math.floor(width / 2)
    const { min, max } = waveformPeaks(audio.samples, bars)
    let peak = 0.05
    for (let i = 0; i < bars; i++) peak = Math.max(peak, max[i], -min[i])
    for (let i = 0; i < bars; i++) {
      const t = ((i + 0.5) / bars) * duration
      ctx.fillStyle = t >= sel.start && t <= sel.end ? '#ff8a78' : '#4a5263'
      const top = h / 2 - (max[i] / peak) * (h / 2 - 4)
      const bottom = h / 2 - (min[i] / peak) * (h / 2 - 4)
      ctx.fillRect(i * 2, top, 1.5, Math.max(1, bottom - top))
    }
    if (player.playing) {
      ctx.fillStyle = '#fff'
      ctx.fillRect(x(player.position), 0, 1.5, h)
    }
  }, [audio, sel, width, duration, player.playing, player.position])

  const timeAt = (e: ReactPointerEvent) => {
    const r = wrapRef.current!.getBoundingClientRect()
    return Math.min(duration, Math.max(0, ((e.clientX - r.left) / r.width) * duration))
  }

  const onPointerDown = (e: ReactPointerEvent) => {
    if (!sel) return
    const t = timeAt(e)
    const handle = (e.target as HTMLElement).dataset.handle as 'start' | 'end' | undefined
    if (handle) {
      dragRef.current = handle
      wrapRef.current!.setPointerCapture(e.pointerId)
      e.preventDefault()
    } else {
      // Click on the waveform: listen from there. Inside or before the selection, play to its end;
      // past it, play on to the end of the recording so you can hear what widening it would add.
      player.play(t, t < sel.end ? undefined : duration)
    }
  }

  const onPointerMove = (e: ReactPointerEvent) => {
    if (!dragRef.current || !sel) return
    const t = timeAt(e)
    setSel(dragRef.current === 'start' ? { start: Math.min(t, sel.end - 0.1), end: sel.end } : { start: sel.start, end: Math.max(t, sel.start + 0.1) })
  }

  const onPointerUp = () => {
    if (dragRef.current && sel) onChange(sel.start, sel.end)
    dragRef.current = null
  }

  const apply = (next: { start: number; end: number }) => {
    setSel(next)
    onChange(next.start, next.end)
  }

  const autoPick = () => {
    if (!audio) return
    const u = findUtterance(audio.samples, audio.rate, duration, maxSeconds)
    if (u) apply(u)
  }

  const pct = (t: number) => `${(t / Math.max(duration, 0.001)) * 100}%`

  return (
    <div
      className="clip-editor"
      data-start={sel?.start.toFixed(3)}
      data-end={sel?.end.toFixed(3)}
      data-duration={duration.toFixed(3)}
    >
      <div
        className="wave"
        ref={wrapRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {audio ? <canvas ref={canvasRef} style={{ width, height: 76 }} /> : <span className="muted">Loading waveform…</span>}
        {sel && (
          <>
            <div className="trim-handle" data-handle="start" style={{ left: pct(sel.start) }} title="Drag to move the start" />
            <div className="trim-handle" data-handle="end" style={{ left: pct(sel.end) }} title="Drag to move the end" />
          </>
        )}
      </div>
      <div className="clip-times">
        {sel ? (
          <>
            <span>
              {fmt(sel.start)} → {fmt(sel.end)}
            </span>
            <b>{fmt(sel.end - sel.start)}</b>
            <span className="muted">of {fmt(duration)}</span>
          </>
        ) : (
          <span className="muted">Loading…</span>
        )}
      </div>
      <div className="clip-buttons">
        <button className={`btn voice${player.playing ? ' playing' : ''}`} onClick={() => (player.playing ? player.stop() : player.play())}>
          {player.playing ? '■ Stop' : '▶ Play selection'}
        </button>
        <button className="btn ghost" onClick={autoPick} title="Pick the last spoken line and cut silence">
          Auto-pick line
        </button>
        <button className="btn ghost" onClick={() => apply({ start: 0, end: duration })}>
          Whole clip
        </button>
        <button className="btn ghost" onClick={onClose}>
          Done
        </button>
      </div>
      <p className="hint">Drag the handles to trim. Click the waveform to listen from that point.</p>
    </div>
  )
}
