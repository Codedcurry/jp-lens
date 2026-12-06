import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { RegionSelector } from './RegionSelector'
import type { Region } from '../lib/region'
import { suggestLayout } from '../lib/layout'
import type { TextLayout } from '../lib/settings'

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>
  stream: MediaStream | null
  region: Region | null
  onRegionChange: (r: Region | null) => void
  onShare: () => void
  busy: boolean
  flash: number
  textLayout: TextLayout
  onLayoutChange: (layout: TextLayout) => void
}

/** The shared screen, sized to fit while keeping its aspect ratio, with the selection overlay on top. */
export function ScreenStage({ videoRef, stream, region, onRegionChange, onShare, busy, flash, textLayout, onLayoutChange }: Props) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 })
  const [videoSize, setVideoSize] = useState({ w: 16, h: 9 })

  useEffect(() => {
    const el = stageRef.current!
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setStageSize({ w: width, h: height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const video = videoRef.current!
    video.srcObject = stream
    const update = () => {
      if (video.videoWidth) setVideoSize({ w: video.videoWidth, h: video.videoHeight })
    }
    video.addEventListener('loadedmetadata', update)
    video.addEventListener('resize', update)
    return () => {
      video.removeEventListener('loadedmetadata', update)
      video.removeEventListener('resize', update)
    }
  }, [stream, videoRef])

  // Offer to switch text direction when the box shape clearly doesn't match it.
  const [dismissed, setDismissed] = useState<Region | null>(null)
  const suggestion =
    stream && region && region !== dismissed
      ? suggestLayout(region.w * videoSize.w, region.h * videoSize.h, textLayout)
      : null

  const ratio = videoSize.w / videoSize.h
  const frameW = Math.min(stageSize.w, stageSize.h * ratio)
  const frameH = frameW / ratio

  return (
    <div className="stage" ref={stageRef}>
      <div className="frame" style={{ width: frameW, height: frameH, display: stream ? undefined : 'none' }}>
        <video ref={videoRef} autoPlay muted playsInline />
        {stream && (
          <RegionSelector
            region={region}
            onChange={onRegionChange}
            videoSize={videoSize}
            busy={busy}
            flash={flash}
          />
        )}
      </div>
      {suggestion && (
        <div className="layout-suggest" role="status">
          <span>
            {suggestion === 'vertical' ? (
              <>
                Tall box. Is this <b>vertical text</b>, like manga?
              </>
            ) : (
              <>
                Wide box. Is this <b>horizontal text</b>?
              </>
            )}
          </span>
          <button className="btn primary" onClick={() => onLayoutChange(suggestion === 'vertical' ? 'vertical' : 'block')}>
            {suggestion === 'vertical' ? 'Read vertically' : 'Read horizontally'}
          </button>
          <button className="icon-btn" aria-label="Dismiss" title="Keep the current setting" onClick={() => setDismissed(region)}>
            ✕
          </button>
        </div>
      )}
      {!stream && (
        <div className="empty-stage">
          <div className="empty-kanji" aria-hidden>
            読
          </div>
          <h2>Share what you're watching or playing</h2>
          <p>
            Pick a game window, a browser tab with YouTube or anime, or your whole screen. Then drag a box
            around the Japanese text to read it.
          </p>
          <button className="btn primary big" onClick={onShare}>
            Share a screen
          </button>
          <ul className="tips">
            <li>
              <b>Want the original voice lines?</b> Share a <b>Chrome tab</b> and tick <i>Share tab audio</i>, or
              share your <b>entire screen</b> with <i>Share system audio</i> on. Window sharing has no audio.
            </li>
            <li>
              <b>Reading manga?</b> Switch the text direction to <b>縦 Vertical</b> in the top bar. Vertical text
              read as horizontal comes out scrambled.
            </li>
            <li>Nothing leaves your computer except the text sent for translation and dictionary lookups.</li>
          </ul>
        </div>
      )}
    </div>
  )
}
