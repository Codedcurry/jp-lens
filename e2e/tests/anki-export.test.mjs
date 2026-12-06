// Sentences export as an Anki deck (.apkg): starred or all, with furigana, translation, picture and voice line.
// If ANKI_PYTHON points to a Python with the `anki` package, the decks are also imported with the official
// Anki library to prove Anki accepts them; otherwise that part is reported as skipped.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import initSqlJs from 'sql.js'
import { strFromU8, unzipSync } from 'fflate'
import { captureDuringVoice } from '../flows.mjs'

const here = dirname(fileURLToPath(import.meta.url))

async function readApkg(path) {
  const files = unzipSync(readFileSync(path))
  const SQL = await initSqlJs()
  const db = new SQL.Database(files['collection.anki2'])
  const notes = (db.exec('SELECT flds FROM notes ORDER BY id')[0]?.values ?? []).map(([f]) => {
    const [sentence, reading, translation, picture, audio] = String(f).split('\x1f')
    return { sentence, reading, translation, picture, audio }
  })
  return { files, notes, media: JSON.parse(strFromU8(files['media'])) }
}

/** The media file a field points to, e.g. '[sound:x.wav]' → bytes of x.wav. */
function mediaFile(apkg, ref) {
  const name = ref.match(/\[sound:([^\]]+)\]|src="([^"]+)"/)?.slice(1).find(Boolean)
  const num = Object.entries(apkg.media).find(([, n]) => n === name)?.[0]
  return num ? apkg.files[num] : null
}

export default async function (t) {
  const { send, open, openSource, evaluate, waitFor, check, clickSelector, byText, sleep, shareScreen, drawBox, page, appUrl, pageErrors, onMessage, outDir } = t
  const downloads = join(outDir, 'downloads')
  rmSync(downloads, { recursive: true, force: true })
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true })
  let completed = 0
  onMessage((m) => m.method === 'Browser.downloadProgress' && m.params.state === 'completed' && completed++)
  const newFile = async (count) => {
    const end = Date.now() + 20000
    while (completed < count && Date.now() < end) await sleep(250)
    const files = existsSync(downloads) ? readdirSync(downloads).filter((f) => f.endsWith('.apkg')) : []
    return files.length >= count ? join(downloads, files.sort((a, b) => a.localeCompare(b)).find((f) => !t.seen?.has(f)) ?? files[0]) : null
  }

  const src = await openSource(page('replay-src2.html'))
  const app = await open(appUrl)
  const s = app.sessionId
  check('screen sharing starts', await shareScreen(app))
  await drawBox(s, 0.08, 0.76, 0.92, 0.93)
  await sleep(3000)

  // Two sentences (the subtitle changes every 6 s); star the second.
  await captureDuringVoice(t, src, s)
  await sleep(6500)
  await captureDuringVoice(t, src, s)
  await clickSelector(s, `document.querySelector('.sentence-card [title="Star to keep it"]')`)
  await waitFor(s, "!document.querySelector('.translation .shimmer')", 20000)
  const starredText = await evaluate(s, "(() => { const p = document.querySelector('.jp-sentence').cloneNode(true); p.querySelectorAll('rt').forEach(r => r.remove()); return p.textContent.replace(/\\s/g, '') })()")

  await clickSelector(s, byText('.tabs button', 'History'))
  await sleep(300)
  check('History has an Export to Anki button', await clickSelector(s, byText('button', 'Anki')))
  await sleep(300)
  const choices = await evaluate(s, "[...document.querySelectorAll('.anki-export button')].map(b => b.textContent.trim())")
  check('it offers starred (1) or all (2) sentences', choices.some((c) => /starred/i.test(c) && /\b1\b/.test(c)) && choices.some((c) => /all/i.test(c) && /\b2\b/.test(c)), JSON.stringify(choices))

  // Starred only.
  await clickSelector(s, byText('.anki-export button', 'tarred'))
  const starredPath = await newFile(1)
  check('an .apkg file downloads', !!starredPath, String(starredPath))
  if (!starredPath) return
  t.seen = new Set([starredPath.split(/[\\/]/).pop()])
  const deck = await readApkg(starredPath)
  check('starred export has just the starred sentence', deck.notes.length === 1 && deck.notes[0].sentence.replace(/\s/g, '') === starredText, JSON.stringify(deck.notes.map((n) => n.sentence)))
  const n = deck.notes[0] ?? {}
  check('...with furigana in Anki format', /\S\[[ぁ-ん]+\]/.test(n.reading ?? ''), n.reading)
  check('...and its translation', (n.translation ?? '').length > 3, n.translation)
  const pic = n.picture && mediaFile(deck, n.picture)
  check('...and the captured picture (JPEG)', !!pic && pic[0] === 0xff && pic[1] === 0xd8, n.picture)
  const voice = n.audio && mediaFile(deck, n.audio)
  const wavInfo = voice && { rate: new DataView(voice.buffer, voice.byteOffset).getUint32(24, true), channels: voice[22], seconds: (voice.length - 44) / new DataView(voice.buffer, voice.byteOffset).getUint32(28, true) }
  check('...and the voice line, trimmed to the line (full quality WAV, ≤ 3 s)', !!wavInfo && wavInfo.rate >= 44100 && wavInfo.channels === 2 && wavInfo.seconds > 0.5 && wavInfo.seconds <= 3, JSON.stringify(wavInfo))

  // All sentences.
  await clickSelector(s, byText('button', 'Anki'))
  await sleep(300)
  await clickSelector(s, byText('.anki-export button', 'All'))
  const allPath = await newFile(2)
  const all = allPath && (await readApkg(allPath))
  check('"All" export has both sentences', !!all && all.notes.length === 2, JSON.stringify(all?.notes?.map((x) => x.sentence)))
  if (!allPath) return
  t.seen.add(allPath.split(/[\\/]/).pop())

  // Choosing sentences by hand.
  const otherText = all.notes.map((x) => x.sentence.replace(/\s/g, '')).find((x) => x !== starredText)
  const selected = () => evaluate(s, "document.querySelector('.select-bar')?.textContent.match(/(\\d+) selected/)?.[1] ?? null")
  const item = (text) => `[...document.querySelectorAll('.history-list li')].find(li => li.textContent.replace(/\\s/g, '').includes('${text.slice(0, 4)}'))`
  await clickSelector(s, byText('button', 'Anki'))
  await sleep(300)
  check('Anki panel also offers choosing sentences', await clickSelector(s, byText('.anki-export button', 'Choose')))
  await sleep(300)
  check('...which shows a checkbox on each sentence', (await evaluate(s, "document.querySelectorAll('.history-list li input[type=checkbox]').length")) === 2)
  await clickSelector(s, `${item(otherText)}.querySelector('.history-item')`)
  await sleep(300)
  check('clicking a sentence ticks it instead of opening it', (await selected()) === '1' && (await evaluate(s, `${item(otherText)}.querySelector('input[type=checkbox]').checked`)) && (await evaluate(s, "!!document.querySelector('.history-list')")), String(await selected()))

  // Search + "Select all shown" adds the matches; Clear empties the selection.
  await t.setInput(s, '.history-tools input[type=search]', starredText.slice(0, 2))
  await sleep(300)
  await clickSelector(s, byText('.select-bar button', 'all shown'))
  await sleep(200)
  check('"Select all shown" adds the sentences matching the search', (await selected()) === '2', String(await selected()))
  await t.setInput(s, '.history-tools input[type=search]', '')
  await clickSelector(s, byText('.select-bar button', 'Clear'))
  await sleep(200)
  check('"Clear" empties the selection and export is disabled', (await selected()) === '0' && (await evaluate(s, `${byText('.select-bar button', 'Export')}.disabled`)), String(await selected()))
  await clickSelector(s, `${item(otherText)}.querySelector('.history-item')`)
  await sleep(200)

  await clickSelector(s, byText('.select-bar button', 'Export'))
  const chosenPath = await newFile(3)
  const chosen = chosenPath && (await readApkg(chosenPath))
  check('exporting the chosen sentence gives a deck with just that one', !!chosen && chosen.notes.length === 1 && chosen.notes[0].sentence.replace(/\s/g, '') === otherText, JSON.stringify({ file: chosenPath?.split(/[\\/]/).pop(), notes: chosen?.notes?.map((x) => x.sentence) }))
  await sleep(300)
  check('...and the list goes back to normal', (await evaluate(s, "document.querySelectorAll('.history-list li input[type=checkbox]').length")) === 0 && (await evaluate(s, "!document.querySelector('.select-bar')")))

  // The real test: does Anki accept it?
  const python = process.env.ANKI_PYTHON
  if (!python) {
    console.log('  SKIP  importing into Anki (set ANKI_PYTHON to a Python with `pip install anki` to run it)')
  } else {
    const out = JSON.parse(execFileSync(python, [join(here, '..', 'anki', 'verify_import.py'), starredPath, allPath, starredPath], { encoding: 'utf8' }))
    check('Anki imports the decks; re-importing updates instead of duplicating', JSON.stringify(out.notes_after_each_import) === '[1,2,2]', JSON.stringify(out.notes_after_each_import))
    const imported = out.notes.find((x) => x.fields.Sentence.replace(/\s/g, '') === starredText)
    check('...into the "JP Lens" deck with the JP Lens note type', !!imported && imported.deck === 'JP Lens' && imported.notetype === 'JP Lens Sentence', JSON.stringify(imported && { deck: imported.deck, type: imported.notetype }))
    check('...card front shows the picture and sentence', !!imported && imported.question.includes('<img') && imported.question.includes(imported.fields.Sentence), imported?.question?.slice(0, 200))
    check('...card back shows furigana, translation and plays the voice', !!imported && imported.answer.includes('<ruby>') && imported.answer.includes(imported.fields.Translation) && /\[anki:play:a:\d\]/.test(imported.answer), imported?.answer?.slice(-300))
    check('...and Anki stored the picture and voice files', out.media.some((m) => m.endsWith('.jpg')) && out.media.some((m) => m.endsWith('.wav')), JSON.stringify(out.media))
  }
  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '))
}
