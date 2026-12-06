import { useEffect, useRef, useState } from 'react'
import { toStereoWav } from './clipAudio'

/**
 * Plays part of a WAV clip (from `start` to `end` seconds) with the shared volume and
 * speed settings, keeping the pitch natural when slowed down. Plays a stereo copy so
 * the sound is in both ears.
 */
export function useClipPlayer(blob: Blob | undefined, volume: number, rate: number, start = 0, end?: number) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const range = useRef({ start, end })
  range.current = { start, end }
  // A one-off stop point for the current playback, overriding `end`.
  const until = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!blob) return
    let url: string | null = null
    let audio: HTMLAudioElement | null = null
    let frame = 0
    let cancelled = false
    void toStereoWav(blob)
      .catch(() => blob)
      .then((stereo) => {
        if (cancelled) return
        url = URL.createObjectURL(stereo)
        audio = new Audio(url)
        audio.preservesPitch = true
        const tick = () => {
          if (!audio) return
          setPosition(audio.currentTime)
          const stopAt = until.current ?? range.current.end
          if (stopAt !== undefined && audio.currentTime >= stopAt) audio.pause()
          if (!audio.paused) frame = requestAnimationFrame(tick)
        }
        audio.onplay = () => {
          setPlaying(true)
          frame = requestAnimationFrame(tick)
        }
        audio.onpause = audio.onended = () => {
          setPlaying(false)
          cancelAnimationFrame(frame)
        }
        audioRef.current = audio
      })
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      audio?.pause()
      if (url) URL.revokeObjectURL(url)
      audioRef.current = null
      setPlaying(false)
    }
  }, [blob])

  useEffect(() => {
    if (!audioRef.current) return
    audioRef.current.volume = volume
    audioRef.current.playbackRate = rate
  }, [volume, rate])

  /** Plays from `from` (default: the start) until `to` (default: the end of the range). */
  const play = (from?: number, to?: number) => {
    const a = audioRef.current
    if (!a) return
    until.current = to
    a.currentTime = from ?? range.current.start
    a.volume = volume
    a.playbackRate = rate
    // Rejects harmlessly when a pause interrupts it (e.g. a click right past the end).
    a.play().catch(() => {})
  }
  const stop = () => audioRef.current?.pause()

  return {
    playing,
    position,
    play,
    stop,
    toggle: () => (audioRef.current && !audioRef.current.paused ? stop() : play()),
  }
}
