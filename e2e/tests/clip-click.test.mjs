// Clip editor: clicking the waveform while a clip plays always plays from the clicked point,
// and the play/stop button always matches the real audio state.
import { captureDuringVoice } from '../flows.mjs'

const TRACK_AUDIO =
  'window.__media = new Set(); const p = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (!(this instanceof HTMLVideoElement)) window.__media.add(this); return p.call(this) }'

export default async function (t) {
  const { open, openSource, evaluate, waitFor, check, click, clickSelector, byText, sleep, shareScreen, drawBox, page, appUrl, pageErrors } = t
  const src = await openSource(page('replay-src2.html'))
  const app = await open(appUrl, { beforeLoad: TRACK_AUDIO })
  const s = app.sessionId
  check('screen sharing starts', await shareScreen(app))
  await drawBox(s, 0.08, 0.76, 0.92, 0.93)
  await sleep(4000)
  // Capture shortly after the voice stops, so the clip has audio after the picked line to click on.
  await captureDuringVoice(t, src, s, 2400)
  await clickSelector(s, `document.querySelector('[title="Edit clip"]')`)
  check('clip editor opens', await waitFor(s, "!!document.querySelector('.clip-editor canvas')", 8000))
  const sel = await evaluate(s, "(() => { const e = document.querySelector('.clip-editor'); return { start: +e.dataset.start, end: +e.dataset.end, duration: +e.dataset.duration } })()")

  const state =
    "(() => { const a = [...window.__media].at(-1); const b = document.querySelector('.clip-buttons .btn.voice'); return { playing: !!a && !a.paused, t: a ? +a.currentTime.toFixed(2) : null, label: b.textContent.trim() } })()"
  const wave = await evaluate(s, "(() => { const r = document.querySelector('.clip-editor .wave').getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()")
  const xAt = (sec) => wave[0] + (sec / sel.duration) * wave[2]
  const y = wave[1] + wave[3] / 2
  const consistent = (st) => st.playing === st.label.includes('Stop')
  const clickWhilePlaying = async (sec) => {
    await evaluate(s, '[...window.__media].forEach(a => a.pause())')
    await sleep(300)
    await clickSelector(s, byText('.clip-buttons button', 'Play selection'))
    await sleep(700)
    await click(s, xAt(sec), y)
    await sleep(300)
    return evaluate(s, state)
  }

  const before = sel.start / 2
  let st = await clickWhilePlaying(before)
  check('click before the selection: plays from the clicked point', st.playing && st.t >= before && st.t < before + 0.6, JSON.stringify(st))
  check('click before the selection: button shows Stop', consistent(st), JSON.stringify(st))

  const after = sel.end + (sel.duration - sel.end) * 0.3
  st = await clickWhilePlaying(after)
  check('click after the selection: plays from the clicked point', st.playing && st.t >= after && st.t < after + 0.6, JSON.stringify(st))
  check('click after the selection: button shows Stop', consistent(st), JSON.stringify(st))
  await sleep((sel.duration - st.t) * 1000 + 800)
  st = await evaluate(s, state)
  check('...and it plays to the end of the recording, then the button shows Play again', !st.playing && st.t >= sel.duration - 0.1 && consistent(st), JSON.stringify(st))

  const inside = (sel.start + sel.end) / 2
  st = await clickWhilePlaying(inside)
  check('click inside the selection: plays from the clicked point', st.playing && st.t >= inside && st.t < inside + 0.6, JSON.stringify(st))
  await sleep((sel.end - st.t) * 1000 + 800)
  st = await evaluate(s, state)
  check('...and stops at the end of the selection', !st.playing && st.t >= sel.end - 0.05 && st.t < sel.end + 0.3 && consistent(st), JSON.stringify(st))

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '))
}
