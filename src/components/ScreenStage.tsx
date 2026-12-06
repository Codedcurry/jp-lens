import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { RegionSelector } from './RegionSelector'
import type { Region } from '../lib/region'

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>
  stream: MediaStream | null
  region: Region | null
  onRegionChange: (r: Region | null) => void
  onShare: () => void
  busy: boolean
  flash: number
}

/** The shared screen, sized to fit while keeping its aspect ratio, with the selection overlay on top. */
export function ScreenStage({ videoRef, stream, region, onRegionChange, onShare, busy, flash }: Props) {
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
            <li>Nothing leaves your computer except the text sent for translation and dictionary lookups.</li>
          </ul>
        </div>
      )}
    </div>
  )
}
