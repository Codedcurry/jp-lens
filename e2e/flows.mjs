// Steps shared by several browser tests.

/**
 * Presses C relative to the test page's "voice", which plays for 1.5 s out of every 2.5 s:
 * by default 1.4 s into it (while speaking); 2400 ms lands 0.9 s into the silence after it.
 */
export async function captureDuringVoice(t, src, s, msIntoVoice = 1400) {
  while ((((await t.evaluate(src.sessionId, 'window.elapsed()')) - 500) % 2500) > 1300) await t.sleep(50)
  await t.sleep(msIntoVoice)
  // Wait for this capture, not an earlier sentence still on screen: the History count goes up.
  const count = "+(document.querySelector('.tabs')?.textContent.match(/History · (\\d+)/)?.[1] ?? 0)"
  const before = await t.evaluate(s, count)
  await t.key(s, 'c', 'KeyC')
  await t.waitFor(s, `${count} > ${before} && !!document.querySelector('.jp-sentence')`, 90000)
  await t.sleep(300)
}

/**
 * Reads the newest capture's voice clip from IndexedDB and measures it: sample rate, channels,
 * length, and tone strengths (300 Hz, 500 Hz, 10 kHz) per side over the whole clip, plus the strongest
 * short chunk for 10 kHz and 300 Hz (peakHi, peakL300). Null if it has no clip.
 */
export const readLatestClip = (t, s) => t.evaluate(s, "(async () => {\n    const db = await new Promise((res, rej) => { const r = indexedDB.open('jp-lens'); r.onsuccess = () => res(r.result); r.onerror = rej })\n    const all = await new Promise((res) => { const r = db.transaction('captures').objectStore('captures').getAll(); r.onsuccess = () => res(r.result) })\n    const c = all.sort((a, b) => b.createdAt - a.createdAt)[0]\n    if (!c?.clip) return null\n    const buf = new DataView(await c.clip.arrayBuffer())\n    const channels = buf.getUint16(22, true), rate = buf.getUint32(24, true)\n    const frames = (buf.byteLength - 44) / 2 / channels\n    const ch = [0, 1].map((k) => Float32Array.from({ length: frames }, (_, i) => buf.getInt16(44 + (i * channels + Math.min(k, channels - 1)) * 2, true) / 32768))\n    const g = (x, f) => { const w = 2 * Math.PI * f / rate; let s1 = 0, s2 = 0; for (const v of x) { const s0 = v + 2 * Math.cos(w) * s1 - s2; s2 = s1; s1 = s0 } return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - 2 * Math.cos(w) * s1 * s2)) / x.length }\n    // Strongest 2048-sample chunk at f: robust to slight clock drift in the capture path.\n    const peak = (x, f) => { let best = 0; for (let o = 0; o + 2048 <= x.length; o += 1024) best = Math.max(best, g(x.subarray(o, o + 2048), f)); return best }\n    return { peakHi: peak(ch[0], 10000), peakL300: peak(ch[0], 300), channels, rate, seconds: frames / rate, l300: g(ch[0], 300), l500: g(ch[0], 500), r300: g(ch[1], 300), r500: g(ch[1], 500), hi: g(ch[0], 10000), clipStart: c.clipStart, clipEnd: c.clipEnd }\n  })()")
