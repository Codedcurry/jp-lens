// Unit tests for settings defaults. Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SETTINGS, REPLAY_SECONDS } from './settings.ts'

test('instant replay is on and keeps 30 seconds by default', () => {
  assert.equal(DEFAULT_SETTINGS.replayOn, true)
  assert.equal(DEFAULT_SETTINGS.replaySeconds, 30)
})

test('replay length can be set from 5 seconds to 2 minutes', () => {
  assert.equal(REPLAY_SECONDS.min, 5)
  assert.equal(REPLAY_SECONDS.max, 120)
})
