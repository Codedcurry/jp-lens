// Text direction is easy to find (top bar switch) and suggested from the shape of the box drawn.
export default async function (t) {
  const { open, openSource, evaluate, check, clickSelector, byText, sleep, shot, shareScreen, drawBox, page, appUrl, pageErrors } = t
  const layout = (s) => evaluate(s, "JSON.parse(localStorage.getItem('jp-lens:settings') || '{}').textLayout ?? 'block'")
  const pressed = (s, name) =>
    evaluate(
      s,
      `(() => { const g = document.querySelector('[aria-label="Text direction"]'); const b = g && [...g.querySelectorAll('button')].find(b => b.textContent.includes('${name}')); return b ? b.getAttribute('aria-pressed') === 'true' : null })()`,
    )
  const suggestion = (s) => evaluate(s, "document.querySelector('.layout-suggest')?.textContent ?? null")

  await openSource(page('replay-src.html'))
  const app = await open(appUrl)
  const s = app.sessionId
  check('screen sharing starts', await shareScreen(app))

  const hint = await evaluate(s, "document.querySelector('.region-hint')?.textContent.trim()")
  check('hint is just "Drag over the text you want to read"', hint === 'Drag over the text you want to read', JSON.stringify(hint))
  check('the full-screen button says "Select whole screen"', await evaluate(s, `[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Select whole screen')`))
  check('top bar has a Text direction switch', await evaluate(s, `!!document.querySelector('.topbar [aria-label="Text direction"]')`))
  check('...with Horizontal selected by default', (await pressed(s, 'Horizontal')) === true && (await pressed(s, 'Vertical')) === false)

  // A wide box while horizontal: no suggestion.
  await drawBox(s, 0.1, 0.75, 0.9, 0.92)
  check('no suggestion for a wide box while reading horizontally', (await suggestion(s)) === null, String(await suggestion(s)))

  // A tall, narrow box (like a manga speech bubble) while horizontal: suggest vertical.
  await drawBox(s, 0.45, 0.1, 0.52, 0.8)
  const sv = await suggestion(s)
  await shot(s, 'suggestion.png')
  check('a tall box suggests vertical text', !!sv && /vertical/i.test(sv), String(sv))
  await clickSelector(s, "document.querySelector('.layout-suggest .btn')")
  await sleep(300)
  check('...accepting it switches to vertical', (await layout(s)) === 'vertical' && (await pressed(s, 'Vertical')) === true, await layout(s))
  check('...and the suggestion goes away', (await suggestion(s)) === null)

  // A wide box while vertical: suggest horizontal.
  await drawBox(s, 0.1, 0.75, 0.9, 0.92)
  const sh = await suggestion(s)
  check('a wide box while vertical suggests horizontal text', !!sh && /horizontal/i.test(sh), String(sh))
  await clickSelector(s, "document.querySelector('.layout-suggest .btn')")
  await sleep(300)
  check('...accepting it switches back to horizontal', (await layout(s)) === 'block' && (await pressed(s, 'Horizontal')) === true, await layout(s))

  // Dismissing a suggestion keeps the setting.
  await drawBox(s, 0.45, 0.1, 0.52, 0.8)
  await clickSelector(s, `document.querySelector('.layout-suggest [aria-label="Dismiss"]')`)
  await sleep(300)
  check('dismissing a suggestion hides it and keeps the setting', (await suggestion(s)) === null && (await layout(s)) === 'block')

  // The top bar switch works directly, and Settings agrees.
  await clickSelector(s, `[...document.querySelectorAll('[aria-label="Text direction"] button')].find(b => b.textContent.includes('Vertical'))`)
  await sleep(300)
  check('top bar Vertical button switches the setting', (await layout(s)) === 'vertical')
  await clickSelector(s, byText('.tabs button', 'Settings'))
  await sleep(300)
  check('Settings shows the same choice', (await evaluate(s, "[...document.querySelectorAll('.settings select')].some(x => x.value === 'vertical')")) === true)

  const tip = await evaluate(s, "[...document.querySelectorAll('.settings fieldset')].find(f => f.querySelector('legend')?.textContent === 'Reading the screen')?.querySelector('.hint')?.textContent ?? ''")
  check('Reading the screen has a tip to try Text layout and Image cleanup when words come out wrong', /text layout/i.test(tip) && /image cleanup/i.test(tip), tip)

  check('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | '))
}
