// Unit tests for the storage summary shown in Settings. Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatBytes, storageSummary } from './storage.ts'
import type { Capture } from './history.ts'
import type { SavedClip } from './clips.ts'

const capture = (id: string, clipBytes: number, image: string, starred = false): Capture => ({
  id,
  createdAt: 0,
  text: 'テスト',
  image,
  confidence: 90,
  clip: clipBytes ? new Blob([new Uint8Array(clipBytes)]) : undefined,
  starred,
})

const clip = (segmentBytes: number[], wavBytes: number, thumbnail: string): SavedClip => ({
  id: 'c',
  createdAt: 0,
  title: 'Clip',
  segments: segmentBytes.map((n, i) => ({ start: i, end: i + 1, blob: new Blob([new Uint8Array(n)]) })),
  inTime: 0,
  outTime: 1,
  audio: wavBytes ? { wav: new Blob([new Uint8Array(wavBytes)]), startTime: 0 } : undefined,
  thumbnail,
})

test('counts sentences, unstarred sentences and saved clips', () => {
  const s = storageSummary([capture('a', 0, ''), capture('b', 0, '', true), capture('c', 0, '')], [clip([1], 0, '')])
  assert.equal(s.sentences.count, 3)
  assert.equal(s.unstarred, 2)
  assert.equal(s.clips.count, 1)
})

test('adds up voice clips and screenshots for sentences', () => {
  const s = storageSummary([capture('a', 1000, 'x'.repeat(500)), capture('b', 2000, 'y'.repeat(300))], [])
  assert.ok(s.sentences.bytes >= 3800 && s.sentences.bytes < 4000, String(s.sentences.bytes))
})

test('adds up video segments, audio and thumbnails for saved clips', () => {
  const s = storageSummary([], [clip([5000, 7000], 3000, 'z'.repeat(1000))])
  assert.ok(s.clips.bytes >= 16000 && s.clips.bytes < 16200, String(s.clips.bytes))
})

test('formats sizes for people', () => {
  assert.equal(formatBytes(0), '0 KB')
  assert.equal(formatBytes(1500), '1 KB')
  assert.equal(formatBytes(2_500_000), '2.5 MB')
  assert.equal(formatBytes(1_250_000_000), '1.25 GB')
})
