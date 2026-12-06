// A saved clip can be downloaded as one video file: the marked part only, with full-quality stereo audio.
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

export default async function (t) {
  const { send, open, openSource, evaluate, waitFor, check, clickSelector, byText, key, sleep, shareScreen, page, appUrl, pageErrors, onMessage, outDir } = t
  const downloads = join(outDir, 'downloads')
  rmSync(downloads, { recursive: true, force: true })
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true })
  let finished = null
  onMessage((m) => {
    if (m.method === 'Browser.downloadWillBegin') console.log('    download starting:', m.params.suggestedFilename)
    if (m.method === 'Browser.downloadProgress' && m.params.state === 'completed') finished = true
  })

  await openSource(page('replay-src2.html'))
  const app = await open(appUrl)
  const s = app.sessionId
  check('screen sharing starts', await shareScreen(app))
  await sleep(12000)

  // Save a clip from the replay: about 5 s, from the start.
  await clickSelector(s, byText('button', 'Replay'))
  await waitFor(s, "!!document.querySelector('.replay')", 8000)
  await sleep(1000)
  await key(s, 'Home', 'Home')
  await sleep(500)
  await key(s, 'i', 'KeyI')
  await key(s, 'ArrowRight', 'ArrowRight')
  await sleep(500)
  await key(s, 'o', 'KeyO')
  const marked = await evaluate(s, "document.querySelector('.range-label')?.textContent ?? ''")
  await clickSelector(s, byText('button', 'Save clip'))
  await sleep(1500)
  await key(s, 'Escape', 'Escape')
  await clickSelector(s, byText('.tabs button', 'History'))
  await sleep(300)
  await clickSelector(s, byText('.segmented button', 'Clips'))
  await sleep(300)
  await clickSelector(s, "document.querySelector('.clip-row')")
  check('saved clip opens', await waitFor(s, "!!document.querySelector('.replay .clip-title')", 5000))
  const title = await evaluate(s, "document.querySelector('.replay .clip-title').value")
  await sleep(1000) // let the clip load, as a person would

  check('saved clip has a Download video button', await clickSelector(s, byText('.replay button', 'Download')))
  check('shows progress while preparing the video', await waitFor(s, `/\\d+\\s?%/.test(document.querySelector('.replay')?.textContent ?? '')`, 3000))
  const end = Date.now() + 30000
  while (!finished && Date.now() < end) await sleep(250)
  const files = existsSync(downloads) ? readdirSync(downloads).filter((f) => !f.endsWith('.crdownload')) : []
  check('a .webm file is downloaded, named after the clip', files.length === 1 && files[0].endsWith('.webm') && files[0].includes(title.slice(0, 4)), JSON.stringify({ files, title }))
  if (files.length !== 1) return
  const bytes = readFileSync(join(downloads, files[0]))
  console.log(`    ${files[0]}: ${(statSync(join(downloads, files[0])).size / 1e6).toFixed(2)} MB, marked ${marked}`)

  // Inspect the file inside the browser: audio via decodeAudioData, picture via a <video>.
  const info = await evaluate(
    s,
    `(async () => {
      const bytes = Uint8Array.from(atob('${bytes.toString('base64')}'), (c) => c.charCodeAt(0))
      const ctx = new AudioContext()
      const audio = await ctx.decodeAudioData(bytes.buffer.slice(0))
      const g = (x, f) => { const w = 2 * Math.PI * f / audio.sampleRate; let s1 = 0, s2 = 0; for (const v of x) { const s0 = v + 2 * Math.cos(w) * s1 - s2; s2 = s1; s1 = s0 } return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2)) / x.length }
      const L = audio.getChannelData(0), R = audio.getChannelData(audio.numberOfChannels > 1 ? 1 : 0)
      const v = document.createElement('video')
      v.muted = true
      v.src = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' }))
      await new Promise((r) => { v.onloadeddata = r; v.onerror = r })
      v.currentTime = 1.5
      await new Promise((r) => { v.onseeked = r; setTimeout(r, 2000) })
      const c = document.createElement('canvas')
      c.width = 64; c.height = 36
      c.getContext('2d').drawImage(v, 0, 0, 64, 36)
      const px = c.getContext('2d').getImageData(0, 0, 64, 36).data
      let sum = 0
      for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2]
      return { seconds: audio.duration, channels: audio.numberOfChannels, l300: g(L, 300), l500: g(L, 500), r300: g(R, 300), r500: g(R, 500), width: v.videoWidth, brightness: sum / (px.length / 4) / 3 }
    })()`,
  )
  const want = Number(marked.split(':')[1] ?? marked)
  check('video length matches the marked part (±0.7 s)', Math.abs(info.seconds - want) <= 0.7, JSON.stringify({ seconds: info.seconds, marked }))
  check('audio is true stereo (left 300 Hz, right 500 Hz)', info.channels === 2 && info.l300 > 5 * info.l500 && info.r500 > 5 * info.r300, JSON.stringify(info))
  check('picture is there (not black)', info.width > 0 && info.brightness > 20, JSON.stringify({ width: info.width, brightness: info.brightness }))
  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '))
}
