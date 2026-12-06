import type { SqlJsStatic } from 'sql.js'
import { strToU8, zipSync } from 'fflate'
import type { RubyPart } from './japanese'

/**
 * Anki deck export (.apkg): a zip with an SQLite collection in Anki's schema 11 (which every
 * Anki version imports, desktop and mobile), a `media` index, and the media files numbered 0, 1, 2…
 * Built from Anki's published schema (rslib/src/storage/schema11.sql) and genanki's defaults.
 */

export interface AnkiNote {
  /** Stable id of the sentence, so exporting again updates the card instead of duplicating it. */
  id: string
  createdAt: number
  sentence: string
  /** Sentence with furigana in Anki's format, e.g. "昨日[きのう]、 寿司[すし]を…". */
  reading: string
  translation: string
  picture: { name: string; data: Uint8Array }
  audio?: { name: string; data: Uint8Array }
}

/** Furigana in Anki's format: a space before each word with a reading, so the reading binds to it alone. */
export function ankiFurigana(parts: RubyPart[]): string {
  let out = ''
  for (const p of parts) {
    if (p.ruby) {
      if (out && !out.endsWith(' ')) out += ' '
      out += `${p.text}[${p.ruby}]`
    } else out += p.text
  }
  return out
}

const MODEL_ID = 1765000000001 // fixed, so every export uses the same note type
const FIELDS = ['Sentence', 'Reading', 'Translation', 'Picture', 'Audio']

const CSS = `.card { font-family: "Noto Sans JP", "Yu Gothic", "Hiragino Sans", sans-serif; font-size: 20px; text-align: center; color: #1d1d1f; background: #fff; }
.pic img { max-width: 100%; max-height: 40vh; border-radius: 6px; }
.jp { font-size: 30px; line-height: 1.9; margin: 14px 0; }
.tr { color: #555; margin: 10px 0; }`

const FRONT = `<div class="pic">{{Picture}}</div>
<div class="jp">{{Sentence}}</div>`

const BACK = `<div class="pic">{{Picture}}</div>
<div class="jp">{{furigana:Reading}}</div>
<hr id="answer">
<div class="tr">{{Translation}}</div>
{{Audio}}`

/** A stable number from a string (for ids). */
function hash(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

const SCHEMA = `
CREATE TABLE col (id integer PRIMARY KEY, crt integer NOT NULL, mod integer NOT NULL, scm integer NOT NULL, ver integer NOT NULL,
  dty integer NOT NULL, usn integer NOT NULL, ls integer NOT NULL, conf text NOT NULL, models text NOT NULL, decks text NOT NULL,
  dconf text NOT NULL, tags text NOT NULL);
CREATE TABLE notes (id integer PRIMARY KEY, guid text NOT NULL, mid integer NOT NULL, mod integer NOT NULL, usn integer NOT NULL,
  tags text NOT NULL, flds text NOT NULL, sfld integer NOT NULL, csum integer NOT NULL, flags integer NOT NULL, data text NOT NULL);
CREATE TABLE cards (id integer PRIMARY KEY, nid integer NOT NULL, did integer NOT NULL, ord integer NOT NULL, mod integer NOT NULL,
  usn integer NOT NULL, type integer NOT NULL, queue integer NOT NULL, due integer NOT NULL, ivl integer NOT NULL, factor integer NOT NULL,
  reps integer NOT NULL, lapses integer NOT NULL, left integer NOT NULL, odue integer NOT NULL, odid integer NOT NULL,
  flags integer NOT NULL, data text NOT NULL);
CREATE TABLE revlog (id integer PRIMARY KEY, cid integer NOT NULL, usn integer NOT NULL, ease integer NOT NULL, ivl integer NOT NULL,
  lastIvl integer NOT NULL, factor integer NOT NULL, time integer NOT NULL, type integer NOT NULL);
CREATE TABLE graves (usn integer NOT NULL, oid integer NOT NULL, type integer NOT NULL);
CREATE INDEX ix_notes_usn ON notes (usn);
CREATE INDEX ix_cards_usn ON cards (usn);
CREATE INDEX ix_revlog_usn ON revlog (usn);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_cid ON revlog (cid);
CREATE INDEX ix_notes_csum ON notes (csum);`

/** Builds the .apkg file for these notes in a deck called `deckName`. */
export function buildApkg(deckName: string, notes: AnkiNote[], SQL: SqlJsStatic): Uint8Array {
  const now = Date.now()
  const nowSec = Math.floor(now / 1000)
  const deckId = 1_700_000_000_000 + (hash(deckName) % 1_000_000_000)

  const model = {
    id: String(MODEL_ID),
    name: 'JP Lens Sentence',
    type: 0,
    mod: nowSec,
    usn: -1,
    sortf: 0,
    did: deckId,
    tmpls: [{ name: 'Read the sentence', ord: 0, qfmt: FRONT, afmt: BACK, bqfmt: '', bafmt: '', bfont: '', bsize: 0, did: null }],
    flds: FIELDS.map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: 'Arial', size: 20, media: [] })),
    css: CSS,
    latexPre:
      '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n',
    latexPost: '\\end{document}',
    latexsvg: false,
    req: [[0, 'any', [0]]],
    tags: [],
    vers: [],
  }
  const deck = (id: number, name: string) => ({
    id,
    name,
    desc: '',
    conf: 1,
    dyn: 0,
    collapsed: false,
    extendNew: 0,
    extendRev: 50,
    mod: nowSec,
    usn: -1,
    newToday: [0, 0],
    revToday: [0, 0],
    lrnToday: [0, 0],
    timeToday: [0, 0],
  })
  const dconf = {
    id: 1,
    name: 'Default',
    mod: 0,
    usn: 0,
    maxTaken: 60,
    autoplay: true,
    timer: 0,
    replayq: true,
    new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 7], order: 1, perDay: 20, separate: true },
    lapse: { delays: [10], leechAction: 0, leechFails: 8, minInt: 1, mult: 0 },
    rev: { bury: true, ease4: 1.3, fuzz: 0.05, ivlFct: 1, maxIvl: 36500, minSpace: 1, perDay: 100 },
  }
  const conf = {
    activeDecks: [deckId],
    curDeck: deckId,
    curModel: String(MODEL_ID),
    newSpread: 0,
    collapseTime: 1200,
    timeLim: 0,
    estTimes: true,
    dueCounts: true,
    sortType: 'noteFld',
    sortBackwards: false,
    nextPos: notes.length + 1,
    addToCur: true,
  }

  const db = new SQL.Database()
  db.run(SCHEMA)
  db.run('INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)', [
    Math.floor(nowSec / 86400) * 86400,
    now,
    now,
    JSON.stringify(conf),
    JSON.stringify({ [MODEL_ID]: model }),
    JSON.stringify({ 1: deck(1, 'Default'), [deckId]: deck(deckId, deckName) }),
    JSON.stringify({ 1: dconf }),
    '{}',
  ])

  // Media files are stored as 0, 1, 2… with a name index.
  const media: Record<string, string> = {}
  const zipFiles: Record<string, Uint8Array> = {}
  const addMedia = (file: { name: string; data: Uint8Array }) => {
    const num = String(Object.keys(media).length)
    media[num] = file.name
    zipFiles[num] = file.data
  }

  const usedIds = new Set<number>()
  notes.forEach((n, i) => {
    let id = n.createdAt
    while (usedIds.has(id)) id++
    usedIds.add(id)
    addMedia(n.picture)
    if (n.audio) addMedia(n.audio)
    const fields = [n.sentence, n.reading, n.translation, `<img src="${n.picture.name}">`, n.audio ? `[sound:${n.audio.name}]` : '']
    db.run('INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, 0, 0, ?)', [
      id,
      `jplens-${n.id}`,
      MODEL_ID,
      nowSec,
      ' JP-Lens ',
      fields.join('\x1f'),
      n.sentence,
      '',
    ])
    db.run('INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, ?)', [id, id, deckId, nowSec, i + 1, ''])
  })

  zipFiles['collection.anki2'] = db.export()
  zipFiles['media'] = strToU8(JSON.stringify(media))
  db.close()
  // Media is already compressed (JPEG) or small; store everything without extra compression work for big WAVs.
  return zipSync(zipFiles, { level: 6 })
}
