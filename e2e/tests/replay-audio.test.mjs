// Instant replay length and switch, and full-quality voice clips.
// The test page plays 300 Hz in the left ear, 500 Hz in the right, and a quiet 10 kHz tone in both.
import { captureDuringVoice, readLatestClip } from '../flows.mjs'

const COUNT_SHARE_PROMPTS =
  'window.__gdm = 0; const g = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getDisplayMedia = (o) => { window.__gdm++; return g(o) }'

export default async function (t) {
  const { open, openSource, evaluate, waitFor, check, clickSelector, byText, key, sleep, shareScreen, setInput, page, appUrl, pageErrors } = t

  // Seconds shown in the replay header ("last 0:30.0").
  const replaySpan = (s) =>
    evaluate(s, "(() => { const m = document.querySelector('.replay-title')?.textContent.match(/(\\d+):(\\d+(?:\\.\\d+)?)/); return m ? +m[1] * 60 + +m[2] : null })()")
  const openReplay = async (s) => {
    await clickSelector(s, byText('button', 'Replay'))
    await waitFor(s, "!!document.querySelector('.replay-title')", 8000)
    await sleep(500)
    const span = await replaySpan(s)
    await key(s, 'Escape', 'Escape')
    await waitFor(s, "!document.querySelector('.replay')", 3000)
    return span
  }

  const src = await openSource(page('replay-src2.html'))
  const app = await open(appUrl, { beforeLoad: COUNT_SHARE_PROMPTS })
  const s = app.sessionId
  await waitFor(s, "!!document.querySelector('.empty-stage') && !document.body.innerText.includes('loading dictionary')", 90000)

  // Settings: length slider, 5 s to 2 min, 30 s by default.
  await clickSelector(s, byText('.tabs button', 'Settings'))
  const slider = await evaluate(s, "(() => { const el = document.querySelector('input[aria-label=\"Instant replay length\"]'); return el && { min: +el.min, max: +el.max, value: +el.value } })()")
  check('replay length slider: 5 s to 2 min, default 30 s', !!slider && slider.min === 5 && slider.max === 120 && slider.value === 30, JSON.stringify(slider))

  if (!(await shareScreen(app))) throw new Error('sharing did not start')
  const toggle = "document.querySelector('input[aria-label=\"Record for instant replay\"]')"
  check('top bar has a replay recording switch, on by default', await evaluate(s, `(() => { const t = ${toggle}; return !!t && t.checked })()`))

  // Live capture during the "voice": the stored clip should be full quality, true stereo.
  const sharedAt = Date.now()
  await sleep(4000)
  await captureDuringVoice(t, src, s)
  await sleep(1500)
  const clip = await readLatestClip(t, s)
  check('voice clip is stored at full sample rate (≥ 44.1 kHz)', !!clip && clip.rate >= 44100, JSON.stringify(clip))
  check('voice clip is true stereo (left and right differ)', !!clip && clip.channels === 2 && clip.l300 > 5 * clip.l500 && clip.r500 > 5 * clip.r300, JSON.stringify(clip))
  // The page plays 10 kHz at a quarter of the 300 Hz tone's level (ratio 0.25). Require at least half of that,
  // measured on short chunks (a whole-clip measurement at 10 kHz is thrown off by tiny clock drift in tab capture).
  // Old 16 kHz clips could not contain 10 kHz at all.
  check(
    'voice clip keeps high frequencies (10 kHz at ≥ half its level relative to the voice tone)',
    !!clip && clip.peakHi / clip.peakL300 >= 0.125,
    JSON.stringify({ ratio: clip && clip.peakHi / clip.peakL300 }),
  )
  check('stored audio is cropped around the line (≤ 10 s)', !!clip && clip.seconds <= 10 && clip.clipStart >= 0 && clip.clipEnd <= clip.seconds, JSON.stringify(clip))

  // After ~38 s of sharing, the replay holds about the last 30 s.
  while (Date.now() - sharedAt < 38000) await sleep(250)
  const span30 = await openReplay(s)
  check('replay covers about the last 30 s', span30 !== null && span30 >= 24 && span30 <= 30.5, String(span30))

  // Switching recording off removes the replay; switching it back on starts fresh, without re-sharing.
  await clickSelector(s, `${toggle}.closest('label')`)
  check('switching recording off hides the Replay button', await waitFor(s, `!${byText('button', 'Replay')}`, 3000))
  check('...and the switch shows off', await evaluate(s, `!${toggle}.checked`))
  await clickSelector(s, `${toggle}.closest('label')`)
  await sleep(4000)
  check('switching it back on brings Replay back', await waitFor(s, `!!${byText('button', 'Replay')}`, 3000))
  const fresh = await openReplay(s)
  check('...with a fresh recording (only the last few seconds)', fresh !== null && fresh <= 6, String(fresh))
  const prompts = await evaluate(s, 'window.__gdm')
  check('...without asking to share the screen again', prompts === 1, String(prompts))

  // Changing the length applies right away.
  await clickSelector(s, byText('.tabs button', 'Settings'))
  await setInput(s, 'input[aria-label="Instant replay length"]', 5)
  await sleep(12000)
  const span5 = await openReplay(s)
  check('a 5 s replay length applies while sharing', span5 !== null && span5 >= 3 && span5 <= 5.2, String(span5))

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '))
}
