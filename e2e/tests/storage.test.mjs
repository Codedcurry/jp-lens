// Settings shows how much space sentences and clips use, and can delete unstarred sentences (with a confirm step).
import { captureDuringVoice } from '../flows.mjs'

export default async function (t) {
  const { open, openSource, evaluate, waitFor, check, clickSelector, byText, sleep, shareScreen, drawBox, page, appUrl, pageErrors } = t
  const src = await openSource(page('replay-src2.html'))
  const app = await open(appUrl)
  const s = app.sessionId
  check('screen sharing starts', await shareScreen(app))
  await drawBox(s, 0.08, 0.76, 0.92, 0.93)
  await sleep(3000)

  // Two sentences with voice clips; star the second.
  await captureDuringVoice(t, src, s)
  await sleep(6500) // the subtitle changes every 6 s
  await captureDuringVoice(t, src, s)
  await waitFor(s, "document.querySelectorAll('.history-list li').length >= 0", 1000)
  await clickSelector(s, `document.querySelector('.sentence-card [title="Star to keep it"]')`)
  await sleep(500)

  await clickSelector(s, byText('.tabs button', 'Settings'))
  await sleep(500)
  const row = (name) => evaluate(s, `document.querySelector('[data-storage="${name}"] dd')?.textContent ?? null`)
  const sentences = await row('sentences')
  check('Settings shows sentences and their size', !!sentences && /\b2\b/.test(sentences) && /\d+(\.\d+)?\s?(KB|MB)/.test(sentences), String(sentences))
  check('...and saved clips', (await row('clips')) !== null, String(await row('clips')))
  check('...and total browser storage used', /used/i.test((await row('total')) ?? ''), String(await row('total')))

  const del = byText('.storage button', 'unstarred')
  check('offers to delete the 1 unstarred sentence', (await evaluate(s, `${del}?.textContent ?? ''`)).includes('Delete 1 unstarred sentence'), await evaluate(s, `${del}?.textContent ?? ''`))
  await clickSelector(s, del)
  await sleep(300)
  check('first click asks to confirm instead of deleting', /again/i.test(await evaluate(s, "document.querySelector('.storage button.danger')?.textContent ?? ''")) && /\b2\b/.test((await row('sentences')) ?? ''))
  await clickSelector(s, "document.querySelector('.storage button.danger')")
  await sleep(800)
  check('second click deletes it; the starred one stays', /\b1\b/.test((await row('sentences')) ?? ''), String(await row('sentences')))
  await clickSelector(s, byText('.tabs button', 'History'))
  await sleep(300)
  const left = await evaluate(s, "[...document.querySelectorAll('.history-list li')].map(li => li.querySelector('[title=\"Unstar\"]') ? 'starred' : 'unstarred')")
  check('History has only the starred sentence', left.length === 1 && left[0] === 'starred', JSON.stringify(left))

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '))
}
