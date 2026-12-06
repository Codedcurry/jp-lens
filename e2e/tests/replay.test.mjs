// Instant replay: rewind past a subtitle that has already changed, capture it with its voice line,
// check the clip editor trims the line, and save a clip.
export default async function (t) {
  const { open, openSource, evaluate, waitFor, check, clickSelector, byText, key, shot, sleep, shareScreen, drawBox, page, appUrl } = t
  const src = await openSource(page('replay-src.html'))
  const app = await open(appUrl)
  const s = app.sessionId
  check('screen sharing starts', await shareScreen(app))
  await drawBox(s, 0.08, 0.76, 0.92, 0.93)

  // The source page switches from line A to line B after 6 s.
  while ((await evaluate(src.sessionId, 'window.elapsed()')) < 10000) await sleep(250)
  const live = await evaluate(src.sessionId, "document.getElementById('s').textContent")
  check('source page now shows line B', live.includes('明日'), live)

  check('Replay button exists', await clickSelector(s, byText('button', 'Replay')))
  check('replay viewer opens', await waitFor(s, "!!document.querySelector('.replay')", 8000))
  await sleep(1500)
  await key(s, 'Home', 'Home')
  await sleep(2000)
  await shot(s, '1-replay.png')

  await key(s, 'c', 'KeyC')
  await waitFor(s, "!!document.querySelector('.jp-sentence .word')", 90000)
  const sentence = await evaluate(s, "document.querySelector('.jp-sentence')?.innerText.replace(/\\s/g, '') ?? ''")
  check('capture from replay reads the PAST frame (line A)', sentence.includes('寿司') && sentence.includes('食'), sentence)
  check('captured sentence has the original voice', await waitFor(s, `(() => { const b = ${byText('button', 'Original voice')}; return !!b && !b.disabled })()`, 5000))

  check('Edit clip button exists', await clickSelector(s, `document.querySelector('[title="Edit clip"]')`))
  check('clip editor shows a waveform', await waitFor(s, "!!document.querySelector('.clip-editor canvas')", 5000))
  const sel = await evaluate(s, "(() => { const e = document.querySelector('.clip-editor'); return e ? { start: +e.dataset.start, end: +e.dataset.end, duration: +e.dataset.duration } : null })()")
  check(
    'auto-selected voice line is trimmed (shorter than the stored audio, at least 0.5 s)',
    !!sel && sel.end - sel.start < sel.duration - 0.3 && sel.end - sel.start >= 0.5,
    JSON.stringify(sel),
  )
  await shot(s, '2-editor.png')

  // Mark a range in the replay and save it as a clip.
  await key(s, 'i', 'KeyI')
  await key(s, 'ArrowRight', 'ArrowRight')
  await sleep(800)
  await key(s, 'o', 'KeyO')
  check('Save clip button exists', await clickSelector(s, byText('button', 'Save clip')))
  await sleep(1500)
  await clickSelector(s, byText('.tabs button', 'History'))
  await sleep(300)
  await clickSelector(s, byText('button', 'Clips'))
  check('saved clip appears in History → Clips', await waitFor(s, "document.querySelectorAll('.clip-item').length === 1", 5000))
  await shot(s, '3-clips.png')
}
