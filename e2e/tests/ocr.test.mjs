// Reading text: a game-style subtitle, manga with furigana (vertical and horizontal), and small text.
// Checks the text is read correctly, furigana is left out, and the translation and dictionary work.

/** Shares `pageName`, reads the whole frame with the given settings, and returns what was read. */
async function readPage(t, pageName, settings) {
  const { open, evaluate, waitFor, key, shareScreen, sleep, send } = t
  await t.openSource(t.page(pageName))
  const app = await open(t.appUrl)
  const s = app.sessionId
  await waitFor(s, "!!document.querySelector('.app')", 30000)
  // Start from an empty history, so the sentence shown is the one read in this step.
  await evaluate(s, "new Promise((r) => { const q = indexedDB.deleteDatabase('jp-lens'); q.onsuccess = q.onerror = q.onblocked = () => r(true) })")
  await evaluate(
    s,
    `localStorage.setItem('jp-lens:settings', JSON.stringify(${JSON.stringify(settings)})); localStorage.setItem('jp-lens:region', JSON.stringify({ x: 0, y: 0, w: 1, h: 1 }))`,
  )
  await send('Page.reload', {}, s)
  await sleep(1500)
  if (!(await shareScreen(app))) throw new Error('sharing did not start')
  await sleep(800)
  await key(s, 'c', 'KeyC')
  await waitFor(s, "!!document.querySelector('.jp-sentence .word') || !!document.querySelector('.sentence-card .muted')", 120000)
  const text = await evaluate(s, "document.querySelector('.jp-sentence')?.innerText.replace(/\\s/g, '') ?? ''")
  return { s, text }
}

/** Sentence text without the furigana that the app itself adds above words. */
const baseText = (t, s) =>
  t.evaluate(s, "(() => { const p = document.querySelector('.jp-sentence')?.cloneNode(true); p?.querySelectorAll('rt').forEach(r => r.remove()); return p?.textContent.replace(/\\s/g, '') ?? '' })()")

export default async function (t) {
  const { check, evaluate, waitFor, clickSelector, shot } = t

  // Subtitle: OCR, translation and dictionary.
  {
    const { s } = await readPage(t, 'subtitle.html', { textLayout: 'block' })
    const text = await baseText(t, s)
    check('subtitle is read correctly', text.includes('昨日') && text.includes('寿司') && text.includes('食べました'), text)
    await waitFor(s, "!document.querySelector('.translation .shimmer')", 20000)
    const tr = await evaluate(s, "document.querySelector('.translation')?.innerText ?? ''")
    check('translation mentions sushi', /sushi/i.test(tr), tr)
    await clickSelector(s, "[...document.querySelectorAll('.jp-sentence .word')].find(w => w.innerText.includes('べ'))")
    await waitFor(s, "!!document.querySelector('.entry')", 20000)
    const card = await evaluate(s, "document.querySelector('.word-card')?.innerText ?? ''")
    check('dictionary shows 食べる, "to eat"', card.includes('食べる') && /to eat/i.test(card), card.slice(0, 80).replace(/\n/g, ' / '))
    await shot(s, 'subtitle.png')
  }

  // Vertical manga with furigana: the furigana must not end up in the text.
  {
    const { s } = await readPage(t, 'manga-vert.html', { textLayout: 'vertical' })
    const text = await baseText(t, s)
    check('vertical manga is read', text.includes('人の血は') && text.includes('誰'), text)
    check('...without the printed furigana', !text.includes('ひと') && !text.includes('だれ'), text)
    await shot(s, 'manga-vertical.png')
  }

  // Horizontal text with furigana.
  {
    const { s } = await readPage(t, 'manga-horiz.html', { textLayout: 'block' })
    const text = await baseText(t, s)
    check('horizontal text with furigana is read', text.includes('夜') && text.includes('一番') && text.includes('言'), text)
    check('...without the printed furigana', !text.includes('いちばん') && !text.includes('よる'), text)
  }

  // Small text in a large, mostly empty frame.
  {
    const { s } = await readPage(t, 'chi.html', { textLayout: 'block' })
    const text = await baseText(t, s)
    check('small text in a big empty frame is read', text.includes('人の血'), text)
  }
}
