import { useCallback, useEffect, useState } from 'react'

export type TextLayout = 'block' | 'line' | 'vertical'
export type Cleanup = 'auto' | 'binarize' | 'none'

export interface Settings {
  /** Text-to-speech and original clip volume, 0..1 */
  volume: number
  /** Playback speed for text-to-speech and the original clip, 0.5..1.5 */
  rate: number
  /** Name of the chosen speech synthesis voice ('' = first Japanese voice) */
  voiceName: string
  /** Longest voice line picked automatically for a capture, in seconds */
  clipSeconds: number
  /** Keep a rolling recording of the shared screen for instant replay */
  replayOn: boolean
  /** Seconds of screen kept for instant replay */
  replaySeconds: number
  textLayout: TextLayout
  cleanup: Cleanup
  targetLang: string
  showFurigana: boolean
  autoCapture: boolean
  /** Seconds between auto-capture checks */
  autoInterval: number
}

export const DEFAULT_SETTINGS: Settings = {
  volume: 0.9,
  rate: 1,
  voiceName: '',
  clipSeconds: 8,
  replayOn: true,
  replaySeconds: 30,
  textLayout: 'block',
  cleanup: 'auto',
  targetLang: 'en',
  showFurigana: true,
  autoCapture: false,
  autoInterval: 0.8,
}

/** Allowed instant replay lengths, in seconds. */
export const REPLAY_SECONDS = { min: 5, max: 120, step: 5 }

/** "30 s", "1 min", "1 min 30 s". */
export function fmtLength(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return m === 0 ? `${s} s` : s === 0 ? `${m} min` : `${m} min ${s} s`
}

export const TARGET_LANGS: { code: string; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'ko', label: '한국어' },
  { code: 'zh-CN', label: '中文 (简体)' },
  { code: 'zh-TW', label: '中文 (繁體)' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'pt', label: 'Português' },
  { code: 'vi', label: 'Tiếng Việt' },
]

const KEY = 'jp-lens:settings'

export function useSettings() {
  const [settings, setSettings] = useState<Settings>(() => {
    try {
      const raw = localStorage.getItem(KEY)
      return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS
    } catch {
      return DEFAULT_SETTINGS
    }
  })

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(settings))
  }, [settings])

  const update = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => {
    setSettings((s) => ({ ...s, [key]: value }))
  }, [])

  return [settings, update] as const
}

/** useState that persists to localStorage under the given key. */
export function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as T) : initial
    } catch {
      return initial
    }
  })
  useEffect(() => {
    localStorage.setItem(key, JSON.stringify(value))
  }, [key, value])
  return [value, setValue] as const
}
