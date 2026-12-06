import { useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { clampRegion } from '../lib/region'
import type { Region } from '../lib/region'

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

type Drag =
  | { kind: 'draw'; x0: number; y0: number }
  | { kind: 'move'; dx: number; dy: number; start: Region }
  | { kind: 'resize'; handle: Handle; start: Region }

interface Props {
  region: Region | null
  onChange: (r: Region | null) => void
  /** Size of the source video in pixels, for the size label. */
  videoSize: { w: number; h: number }
  busy: boolean
  flash: number
}

export function RegionSelector({ region, onChange, videoSize, busy, flash }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)

  const point = (e: ReactPointerEvent) => {
    const rect = ref.current!.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    }
  }

  const begin = (e: ReactPointerEvent, d: Drag) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    ref.current!.setPointerCapture(e.pointerId)
    setDrag(d)
  }

  const onPointerMove = (e: ReactPointerEvent) => {
    if (!drag) return
    const p = point(e)
    if (drag.kind === 'draw') {
      onChange({
        x: Math.min(drag.x0, p.x),
        y: Math.min(drag.y0, p.y),
        w: Math.abs(p.x - drag.x0),
        h: Math.abs(p.y - drag.y0),
      })
    } else if (drag.kind === 'move') {
      onChange(clampRegion({ ...drag.start, x: p.x - drag.dx, y: p.y - drag.dy }))
    } else {
      const s = drag.start
      let left = s.x
      let top = s.y
      let right = s.x + s.w
      let bottom = s.y + s.h
      if (drag.handle.includes('w')) left = Math.min(p.x, right - 0.01)
      if (drag.handle.includes('e')) right = Math.max(p.x, left + 0.01)
      if (drag.handle.includes('n')) top = Math.min(p.y, bottom - 0.01)
      if (drag.handle.includes('s')) bottom = Math.max(p.y, top + 0.01)
      onChange({ x: left, y: top, w: right - left, h: bottom - top })
    }
  }

  const onPointerUp = () => {
    if (drag?.kind === 'draw' && region) {
      // A click without a real drag shouldn't leave a tiny sliver behind.
      const tooSmall = region.w * videoSize.w < 12 || region.h * videoSize.h < 8
      onChange(tooSmall ? null : clampRegion(region))
    }
    setDrag(null)
  }

  const onBackgroundDown = (e: ReactPointerEvent) => {
    const p = point(e)
    onChange({ x: p.x, y: p.y, w: 0, h: 0 })
    begin(e, { kind: 'draw', x0: p.x, y0: p.y })
  }

  const onRegionDown = (e: ReactPointerEvent) => {
    if (!region) return
    const p = point(e)
    begin(e, { kind: 'move', dx: p.x - region.x, dy: p.y - region.y, start: region })
  }

  const pct = (v: number) => `${v * 100}%`

  return (
    <div
      ref={ref}
      className={`region-layer${drag ? ' dragging' : ''}`}
      onPointerDown={onBackgroundDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {region ? (
        <div
          className={`region${busy ? ' busy' : ''}`}
          style={{ left: pct(region.x), top: pct(region.y), width: pct(region.w), height: pct(region.h) }}
          onPointerDown={onRegionDown}
        >
          <span key={flash} className={flash ? 'region-flash' : undefined} />
          {/* Size readout only while drawing or resizing, placed outside the box so it never covers the text. */}
          {drag && drag.kind !== 'move' && (
            <div className={`region-label${region.y < 0.08 ? ' below' : ''}`}>
              {Math.round(region.w * videoSize.w)} × {Math.round(region.h * videoSize.h)}
            </div>
          )}
          {!drag &&
            HANDLES.map((h) => (
              <div
                key={h}
                className={`handle handle-${h}`}
                onPointerDown={(e) => region && begin(e, { kind: 'resize', handle: h, start: region })}
              />
            ))}
        </div>
      ) : (
        <div className="region-hint">
          <div>
            <strong>Drag over the text</strong> you want to read
          </div>
          <span>subtitles, a dialogue box, or a menu</span>
        </div>
      )}
    </div>
  )
}
