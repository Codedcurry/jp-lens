// Shared helpers for the browser tests: drives headless Chrome over the DevTools protocol.
// Each test gets a fresh browser profile. Screen sharing picks the tab titled JPTEST automatically.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ]
  const found = candidates.find((p) => p && existsSync(p))
  if (!found) throw new Error('Chrome not found. Set CHROME_PATH to your Chrome or Edge executable.')
  return found
}

let nextPort = 9400

/**
 * Starts a browser and returns the helpers a test uses.
 * `results` collects pass/fail; `check(name, ok, detail)` records one.
 */
export async function startBrowser({ outDir, windowSize = '1440,900' }) {
  mkdirSync(outDir, { recursive: true })
  const port = nextPort++
  const chrome = spawn(
    findChrome(),
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${mkdtempSync(join(tmpdir(), 'jp-lens-e2e-'))}`,
      `--window-size=${windowSize}`,
      '--auto-select-tab-capture-source-by-title=JPTEST',
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      // Fake audio device: test tones never reach the speakers, but tab capture still gets them
      // (--mute-audio would silence the capture too).
      '--disable-audio-output',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  let version
  for (let i = 0; i < 100 && !version; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
    } catch {
      await sleep(200)
    }
  }
  if (!version) throw new Error('Chrome did not start')
  const ws = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))

  let nextId = 1
  const pending = new Map()
  const listeners = new Set()
  const pageErrors = []
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data)
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
      return
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails
      pageErrors.push(d.exception?.description ?? d.text)
    }
    for (const fn of listeners) fn(msg)
  })

  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      ws.send(JSON.stringify({ id, method, params, sessionId }))
      setTimeout(() => pending.has(id) && (pending.delete(id), reject(new Error(`${method} timed out`))), 30000)
    })

  let sourceTab = null
  /**
   * Opens the page to be shared (titled JPTEST) as a plain tab, closing the previous one so
   * screen sharing can't pick the wrong page.
   */
  async function openSource(url) {
    if (sourceTab) await send('Target.closeTarget', { targetId: sourceTab.targetId }).catch(() => {})
    const { targetId } = await send('Target.createTarget', { url })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Runtime.enable', {}, sessionId)
    sourceTab = { targetId, sessionId }
    await sleep(500)
    return sourceTab
  }

  let appTab = null
  /** Opens the app (closing the previous app tab). `beforeLoad` runs before the page's own scripts. */
  async function open(url, options) {
    if (appTab) await send('Target.closeTarget', { targetId: appTab.targetId }).catch(() => {})
    appTab = await openTab(url, options)
    return appTab
  }

  /** Opens a tab. `beforeLoad` is injected into the page before its own scripts run. */
  async function openTab(url, { beforeLoad } = {}) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    await send('Runtime.enable', {}, sessionId)
    await send('Page.enable', {}, sessionId)
    if (beforeLoad) await send('Page.addScriptToEvaluateOnNewDocument', { source: beforeLoad }, sessionId)
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId)
    await send('Page.navigate', { url }, sessionId)
    return { targetId, sessionId }
  }

  const evaluate = async (s, expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, s)
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const shot = async (s, name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' }, s)
    writeFileSync(join(outDir, name), Buffer.from(data, 'base64'))
  }
  const waitFor = async (s, expr, ms = 30000) => {
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (await evaluate(s, expr).catch(() => false)) return true
      await sleep(250)
    }
    return false
  }
  const click = async (s, x, y) => {
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, s)
  }
  const clickSelector = async (s, selectorExpr) => {
    const pos = await evaluate(
      s,
      `(() => { const el = ${selectorExpr}; if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [r.x + r.width/2, r.y + r.height/2] })()`,
    )
    if (!pos) return false
    await click(s, ...pos)
    return true
  }
  const byText = (sel, text) => `[...document.querySelectorAll('${sel}')].find(b => b.textContent.includes('${text}'))`
  const keyCodes = { Home: 36, End: 35, ArrowRight: 39, ArrowLeft: 37, Escape: 27 }
  const key = async (s, k, code) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: keyCodes[k] ?? k.toUpperCase().charCodeAt(0) }, s)
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code }, s)
  }
  const drag = async (s, [x0, y0], [x1, y1]) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', clickCount: 1 }, s)
    for (let i = 1; i <= 10; i++)
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * i) / 10, y: y0 + ((y1 - y0) * i) / 10, button: 'left', buttons: 1 }, s)
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', clickCount: 1 }, s)
  }
  /** Slider/input change that React notices. */
  const setInput = (s, selector, value) =>
    evaluate(
      s,
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return el.value })()`,
    )

  const results = []
  const check = (name, ok, detail = '') => {
    results.push({ name, ok: !!ok })
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
  }

  /** Waits for the app to load, shares the JPTEST tab, and brings the app to the front. */
  async function shareScreen(app) {
    const s = app.sessionId
    await waitFor(s, "!!document.querySelector('.empty-stage') && !document.body.innerText.includes('loading dictionary')", 90000)
    await clickSelector(s, "document.querySelector('.empty-stage .btn')")
    const ok = await waitFor(s, "(() => { const v = document.querySelector('video'); return v && v.videoWidth > 0 })()", 15000)
    await send('Target.activateTarget', { targetId: app.targetId })
    await send('Page.bringToFront', {}, s)
    return ok
  }

  /** Drags a box over the shared frame; coordinates are fractions of the frame. */
  async function drawBox(s, x0, y0, x1, y1) {
    const f = await evaluate(s, "(() => { const r = document.querySelector('.frame').getBoundingClientRect(); return [r.x, r.y, r.width, r.height] })()")
    await drag(s, [f[0] + f[2] * x0, f[1] + f[3] * y0], [f[0] + f[2] * x1, f[1] + f[3] * y1])
    await sleep(300)
  }

  function close() {
    try {
      ws.close()
    } catch {}
    chrome.kill()
  }

  return {
    send, open, openSource, evaluate, shot, waitFor, click, clickSelector, byText, key, drag, setInput,
    check, results, pageErrors, onMessage: (fn) => listeners.add(fn), shareScreen, drawBox, close, sleep, outDir,
  }
}
