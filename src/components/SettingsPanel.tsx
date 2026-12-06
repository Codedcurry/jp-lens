import type { Settings } from '../lib/settings'
import { REPLAY_SECONDS, TARGET_LANGS, fmtLength } from '../lib/settings'
import type { Capture } from '../lib/history'
import type { SavedClip } from '../lib/clips'
import { StorageSection } from './StorageSection'

interface Props {
  settings: Settings
  update: <K extends keyof Settings>(key: K, value: Settings[K]) => void
  voices: SpeechSynthesisVoice[]
  captures: Capture[]
  clips: SavedClip[]
  onDeleteUnstarred: () => void
}

export function SettingsPanel({ settings, update, voices, captures, clips, onDeleteUnstarred }: Props) {
  return (
    <div className="settings">
      <fieldset>
        <legend>Reading the screen</legend>
        <label className="field">
          <span>Text layout</span>
          <select value={settings.textLayout} onChange={(e) => update('textLayout', e.target.value as Settings['textLayout'])}>
            <option value="block">Lines of text (subtitles, dialogue boxes)</option>
            <option value="line">A single line</option>
            <option value="vertical">Vertical text (縦書き, manga)</option>
          </select>
        </label>
        <label className="field">
          <span>Image cleanup</span>
          <select value={settings.cleanup} onChange={(e) => update('cleanup', e.target.value as Settings['cleanup'])}>
            <option value="auto">Automatic (recommended)</option>
            <option value="binarize">Strong: pure black and white, for busy backgrounds</option>
            <option value="none">Off: read the image as-is</option>
          </select>
        </label>
        <p className="hint">
          If the captured words come out wrong, try another <b>Text layout</b> or <b>Image cleanup</b> option and
          capture again. Different games, fonts and backgrounds suit different settings.
        </p>
        <label className="field">
          <span>Auto-capture check every</span>
          <div className="inline">
            <input
              type="range"
              min={0.4}
              max={3}
              step={0.1}
              value={settings.autoInterval}
              onChange={(e) => update('autoInterval', Number(e.target.value))}
            />
            <output>{settings.autoInterval.toFixed(1)} s</output>
          </div>
        </label>
      </fieldset>

      <fieldset>
        <legend>Translation and display</legend>
        <label className="field">
          <span>Translate into</span>
          <select value={settings.targetLang} onChange={(e) => update('targetLang', e.target.value)}>
            {TARGET_LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.showFurigana}
            onChange={(e) => update('showFurigana', e.target.checked)}
          />
          Show furigana (readings above kanji)
        </label>
        <p className="hint">
          Word definitions come from Jotoba (JMdict). They're in English, plus German, Spanish or French when you
          pick one of those.
        </p>
      </fieldset>

      <fieldset>
        <legend>Voice</legend>
        <label className="field">
          <span>Text-to-speech voice</span>
          <select
            value={voices.some((v) => v.name === settings.voiceName) ? settings.voiceName : (voices[0]?.name ?? '')}
            onChange={(e) => update('voiceName', e.target.value)}>
            {voices.length === 0 && <option value="">No Japanese voice installed</option>}
            {voices.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
        <p className="hint">
          Tip: Microsoft Edge has much nicer, natural-sounding Japanese voices (such as Nanami and Keita) that play in
          stereo. Open this page in Edge to use them.
        </p>
        <label className="field">
          <span>Longest voice line picked automatically</span>
          <div className="inline">
            <input
              type="range"
              min={2}
              max={15}
              step={1}
              value={settings.clipSeconds}
              onChange={(e) => update('clipSeconds', Number(e.target.value))}
            />
            <output>{settings.clipSeconds} s</output>
          </div>
        </label>
        <p className="hint">
          The app keeps the audio around each capture and picks the spoken line for you, cutting the silence
          after you paused. Use ✂ next to <b>Original voice</b> to adjust it.
        </p>
        <label className="field">
          <span>Instant replay length</span>
          <div className="inline">
            <input
              type="range"
              aria-label="Instant replay length"
              min={REPLAY_SECONDS.min}
              max={REPLAY_SECONDS.max}
              step={REPLAY_SECONDS.step}
              value={settings.replaySeconds}
              onChange={(e) => update('replaySeconds', Number(e.target.value))}
            />
            <output>{fmtLength(settings.replaySeconds)}</output>
          </div>
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.replayOn} onChange={(e) => update('replayOn', e.target.checked)} />
          Record for instant replay while sharing
        </label>
        <p className="hint">
          Keeps a rolling recording of the shared screen so you can rewind a cutscene you can't replay, capture text
          from any moment, and save clips. Also switchable with <b>Rec</b> in the top bar. Changes apply right away.
          Longer replays use more memory (roughly 20–40 MB a minute).
        </p>
      </fieldset>
      <StorageSection captures={captures} clips={clips} onDeleteUnstarred={onDeleteUnstarred} />
    </div>
  )
}
