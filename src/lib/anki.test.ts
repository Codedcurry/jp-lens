// Unit tests for the Anki deck export. Run with: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import initSqlJs from 'sql.js'
import { unzipSync, strFromU8 } from 'fflate'
import { ankiFurigana, buildApkg } from './anki.ts'
import type { AnkiNote } from './anki.ts'

test('furigana in Anki format: a space before each word with a reading', () => {
  assert.equal(
    ankiFurigana([{ text: '昨日', ruby: 'きのう' }, { text: '、' }, { text: '友達', ruby: 'ともだち' }, { text: 'と' }]),
    '昨日[きのう]、 友達[ともだち]と',
  )
  assert.equal(ankiFurigana([{ text: '食', ruby: 'た' }, { text: 'べました' }]), '食[た]べました')
  assert.equal(ankiFurigana([{ text: 'これは' }, { text: '本', ruby: 'ほん' }]), 'これは 本[ほん]')
})

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 5, 6])
const note = (id: string, withAudio = true): AnkiNote => ({
  id,
  createdAt: 1_765_000_000_000,
  sentence: '昨日、寿司を食べました。',
  reading: '昨日[きのう]、 寿司[すし]を 食[た]べました。',
  translation: 'I ate sushi yesterday.',
  picture: { name: `jplens-${id}.jpg`, data: png },
  audio: withAudio ? { name: `jplens-${id}.wav`, data: wav } : undefined,
})

async function open(apkg: Uint8Array) {
  const files = unzipSync(apkg)
  const SQL = await initSqlJs()
  const db = new SQL.Database(files['collection.anki2'])
  const rows = (sql: string) => {
    const r = db.exec(sql)[0]
    return r ? r.values : []
  }
  return { files, db, rows, media: JSON.parse(strFromU8(files['media'])) as Record<string, string> }
}

test('the deck file has a collection and numbered media files', async () => {
  const SQL = await initSqlJs()
  const apkg = buildApkg('JP Lens', [note('a'), note('b', false)], SQL)
  const { files, media } = await open(apkg)
  assert.ok(files['collection.anki2'])
  assert.deepEqual(Object.values(media).sort(), ['jplens-a.jpg', 'jplens-a.wav', 'jplens-b.jpg'])
  for (const [num, name] of Object.entries(media)) {
    assert.ok(files[num], `media file ${num} (${name}) is in the zip`)
    assert.deepEqual([...files[num]], [...(name.endsWith('.wav') ? wav : png)])
  }
})

test('the collection follows Anki schema 11 with one note type and the named deck', async () => {
  const SQL = await initSqlJs()
  const { rows } = await open(buildApkg('JP Lens', [note('a')], SQL))
  const tables = rows("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map((r) => r[0])
  assert.deepEqual(tables, ['cards', 'col', 'graves', 'notes', 'revlog'])
  const [[ver, models, decks]] = rows('SELECT ver, models, decks FROM col') as [number, string, string][]
  assert.equal(ver, 11)
  const types = Object.values(JSON.parse(models)) as { name: string; flds: { name: string }[]; tmpls: unknown[] }[]
  assert.equal(types.length, 1)
  assert.equal(types[0].name, 'JP Lens Sentence')
  assert.deepEqual(types[0].flds.map((f) => f.name), ['Sentence', 'Reading', 'Translation', 'Picture', 'Audio'])
  assert.equal(types[0].tmpls.length, 1)
  assert.ok(Object.values(JSON.parse(decks)).some((d) => (d as { name: string }).name === 'JP Lens'))
})

test('each sentence becomes one note and one new card in the deck', async () => {
  const SQL = await initSqlJs()
  const { rows } = await open(buildApkg('JP Lens', [note('a'), note('b', false)], SQL))
  const notes = rows('SELECT id, flds FROM notes ORDER BY id') as [number, string][]
  assert.equal(notes.length, 2)
  const [sentence, reading, translation, picture, audio] = notes[0][1].split('\x1f')
  assert.equal(sentence, '昨日、寿司を食べました。')
  assert.equal(reading, '昨日[きのう]、 寿司[すし]を 食[た]べました。')
  assert.equal(translation, 'I ate sushi yesterday.')
  assert.equal(picture, '<img src="jplens-a.jpg">')
  assert.equal(audio, '[sound:jplens-a.wav]')
  assert.equal(notes[1][1].split('\x1f')[4], '', 'no audio → empty Audio field')
  const cards = rows('SELECT nid, ord, type, queue FROM cards ORDER BY nid')
  assert.deepEqual(cards, notes.map(([id]) => [id, 0, 0, 0]))
})

test('the same sentence always gets the same note id (re-importing updates instead of duplicating)', async () => {
  const SQL = await initSqlJs()
  const guids = async (ids: string[]) => (await open(buildApkg('JP Lens', ids.map((i) => note(i)), SQL))).rows('SELECT guid FROM notes ORDER BY id').map((r) => r[0])
  const first = await guids(['a', 'b'])
  assert.deepEqual(await guids(['a', 'b']), first)
  assert.notEqual(first[0], first[1])
})
