// Unit tests for suggesting text direction from the box shape. Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { suggestLayout } from './layout.ts'

test('a tall, narrow box suggests vertical text when reading horizontally', () => {
  assert.equal(suggestLayout(80, 400, 'block'), 'vertical')
  assert.equal(suggestLayout(80, 400, 'line'), 'vertical')
})

test('a wide, short box suggests horizontal text when reading vertically', () => {
  assert.equal(suggestLayout(800, 120, 'vertical'), 'horizontal')
})

test('no suggestion when the box already fits the setting', () => {
  assert.equal(suggestLayout(80, 400, 'vertical'), null)
  assert.equal(suggestLayout(800, 120, 'block'), null)
})

test('no suggestion for roughly square or mildly tall boxes (e.g. a whole manga page)', () => {
  assert.equal(suggestLayout(400, 400, 'block'), null)
  assert.equal(suggestLayout(400, 600, 'block'), null)
  assert.equal(suggestLayout(400, 300, 'vertical'), null)
})

test('no suggestion for tiny boxes (still being drawn or a misclick)', () => {
  assert.equal(suggestLayout(4, 40, 'block'), null)
})
