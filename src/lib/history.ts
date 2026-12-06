import { createStore, del, get, keys, set } from 'idb-keyval'

/** One captured sentence, as stored in IndexedDB. */
export interface Capture {
  id: string
  createdAt: number
  text: string
  translation?: string
  /** Language code the translation is in. */
  translationLang?: string
  /** JPEG data URL of the captured region. */
  image: string
  confidence: number
  /** The original audio around the moment of capture (WAV), if the tab's audio was shared. */
  clip?: Blob
  /** The part of `clip` that plays, in seconds. Missing = the whole clip. */
  clipStart?: number
  clipEnd?: number
  starred?: boolean
}

const store = createStore('jp-lens', 'captures')
const MAX_UNSTARRED = 300

export async function saveCapture(c: Capture) {
  await set(c.id, c, store)
}

export async function deleteCapture(id: string) {
  await del(id, store)
}

/** All captures, newest first. Trims old unstarred ones beyond the limit. */
export async function loadCaptures(): Promise<Capture[]> {
  const ids = await keys<string>(store)
  const all = (await Promise.all(ids.map((id) => get<Capture>(id, store)))).filter((c): c is Capture => !!c)
  all.sort((a, b) => b.createdAt - a.createdAt)
  const unstarred = all.filter((c) => !c.starred)
  const excess = unstarred.slice(MAX_UNSTARRED)
  await Promise.all(excess.map((c) => del(c.id, store)))
  const drop = new Set(excess.map((c) => c.id))
  return all.filter((c) => !drop.has(c.id))
}
