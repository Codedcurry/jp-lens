import type { Capture } from './history'
import type { SavedClip } from './clips'

export interface StorageSummary {
  sentences: { count: number; bytes: number }
  /** Sentences that aren't starred (the ones "delete unstarred" would remove). */
  unstarred: number
  clips: { count: number; bytes: number }
}

/** Roughly how much space captures and saved clips take: their audio, video and pictures. */
export function storageSummary(captures: Capture[], clips: SavedClip[]): StorageSummary {
  let sentenceBytes = 0
  for (const c of captures) sentenceBytes += (c.clip?.size ?? 0) + c.image.length + c.text.length * 3 + (c.translation?.length ?? 0)
  let clipBytes = 0
  for (const c of clips) {
    for (const s of c.segments) clipBytes += s.blob.size
    clipBytes += (c.audio?.wav.size ?? 0) + c.thumbnail.length
  }
  return {
    sentences: { count: captures.length, bytes: sentenceBytes },
    unstarred: captures.filter((c) => !c.starred).length,
    clips: { count: clips.length, bytes: clipBytes },
  }
}

/** "820 KB", "2.5 MB", "1.25 GB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.floor(bytes / 1000)} KB`
  if (bytes < 1_000_000_000) return `${+(bytes / 1_000_000).toFixed(1)} MB`
  return `${+(bytes / 1_000_000_000).toFixed(2)} GB`
}
