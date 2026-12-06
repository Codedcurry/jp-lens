// Unit tests for the replay recorder's choices. Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { pickMimeType, replayStart, videoBitrate } from './replay.ts'

test('prefers H.264 (usually hardware-encoded) when the browser can record it', () => {
  const all = () => true
  assert.match(pickMimeType(true, all), /h264|avc1/)
  assert.match(pickMimeType(false, all), /h264|avc1/)
})

test('without H.264, prefers VP8 over the heavier VP9', () => {
  const noH264 = (m: string) => !/h264|avc1/.test(m)
  assert.match(pickMimeType(true, noH264), /vp8/)
})

test('includes audio in the codec string only when there is audio', () => {
  assert.match(pickMimeType(true, () => true), /opus/)
  assert.doesNotMatch(pickMimeType(false, () => true), /opus/)
})

test('bitrate is modest: at most 4 Mbps for 1080p, at least 1 Mbps for small windows', () => {
  assert.ok(videoBitrate(1920, 1080) <= 4_000_000)
  assert.ok(videoBitrate(1920, 1080) >= 2_000_000)
  assert.ok(videoBitrate(640, 360) >= 1_000_000)
  assert.ok(videoBitrate(3840, 2160) <= 4_000_000)
})

test('replay starts no earlier than the chosen length before the newest frame', () => {
  const seg = (start: number, end: number) => ({ start, end, blob: null as unknown as Blob })
  assert.equal(replayStart([seg(0, 8000), seg(7600, 16000)], 5000), 11000)
  assert.equal(replayStart([seg(2000, 6000)], 30000), 2000)
  assert.equal(replayStart([], 30000), 0)
})
