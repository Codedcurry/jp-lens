import { createStore, del, get, keys, set } from 'idb-keyval'
import type { Segment } from './replay'

/** A saved stretch of replay (e.g. a cutscene) to watch again and capture from later. */
export interface SavedClip {
  id: string
  createdAt: number
  title: string
  /** Video segments covering the clip plus a little margin. Times are in recording time (ms). */
  segments: Segment[]
  /** The part of the segments the user marked. */
  inTime: number
  outTime: number
  /** The clip's audio as WAV, for attaching voice lines to captures. */
  audio?: { wav: Blob; startTime: number }
  /** JPEG data URL of a frame. */
  thumbnail: string
}

// idb-keyval allows one object store per database, so clips get their own.
const store = createStore('jp-lens-clips', 'clips')

export const saveClip = (c: SavedClip) => set(c.id, c, store)
export const deleteClip = (id: string) => del(id, store)

export async function loadClips(): Promise<SavedClip[]> {
  const ids = await keys<string>(store)
  const all = (await Promise.all(ids.map((id) => get<SavedClip>(id, store)))).filter((c): c is SavedClip => !!c)
  return all.sort((a, b) => b.createdAt - a.createdAt)
}
