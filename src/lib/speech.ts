import { useEffect, useState } from 'react'

/** Japanese voices installed in this browser/OS, updating when the list loads. */
export function useJapaneseVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  useEffect(() => {
    if (!('speechSynthesis' in window)) return
    const refresh = () =>
      setVoices(
        speechSynthesis
          .getVoices()
          .filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith('ja'))
          // Online/"Natural" voices sound far better, so list them first.
          .sort((a, b) => Number(/natural|online|google/i.test(b.name)) - Number(/natural|online|google/i.test(a.name))),
      )
    refresh()
    speechSynthesis.addEventListener('voiceschanged', refresh)
    return () => speechSynthesis.removeEventListener('voiceschanged', refresh)
  }, [])
  return voices
}

export function speak(
  text: string,
  opts: { voice?: SpeechSynthesisVoice; volume: number; rate: number; onEnd?: () => void },
) {
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'ja-JP'
  if (opts.voice) u.voice = opts.voice
  u.volume = opts.volume
  u.rate = opts.rate
  u.onend = u.onerror = () => opts.onEnd?.()
  speechSynthesis.speak(u)
}

export function stopSpeaking() {
  speechSynthesis.cancel()
}
