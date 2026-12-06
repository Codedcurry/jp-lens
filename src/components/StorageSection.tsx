import { useEffect, useState } from 'react'
import type { Capture } from '../lib/history'
import type { SavedClip } from '../lib/clips'
import { formatBytes, storageSummary } from '../lib/storage'

interface Props {
  captures: Capture[]
  clips: SavedClip[]
  onDeleteUnstarred: () => void
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** How much space sentences and clips take, with a way to clear out unstarred sentences. */
export function StorageSection({ captures, clips, onDeleteUnstarred }: Props) {
  const summary = storageSummary(captures, clips)
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    navigator.storage
      ?.estimate()
      .then((e) => setEstimate({ usage: e.usage ?? 0, quota: e.quota ?? 0 }))
      .catch(() => {})
  }, [captures, clips])

  // The confirm step times out, so a stray click later doesn't delete anything.
  useEffect(() => {
    if (!confirming) return
    const t = window.setTimeout(() => setConfirming(false), 4000)
    return () => clearTimeout(t)
  }, [confirming])

  return (
    <fieldset className="storage">
      <legend>Storage</legend>
      <dl className="storage-rows">
        <div data-storage="sentences">
          <dt>Sentences</dt>
          <dd>
            {plural(summary.sentences.count, 'sentence')} · {formatBytes(summary.sentences.bytes)}
          </dd>
        </div>
        <div data-storage="clips">
          <dt>Saved clips</dt>
          <dd>
            {plural(summary.clips.count, 'clip')} · {formatBytes(summary.clips.bytes)}
          </dd>
        </div>
        <div data-storage="total">
          <dt>Browser storage</dt>
          <dd>
            {estimate
              ? `${formatBytes(estimate.usage)} used of ${formatBytes(estimate.quota)} available`
              : 'used: unknown'}
          </dd>
        </div>
      </dl>
      {summary.unstarred > 0 &&
        (confirming ? (
          <button
            className="btn ghost danger"
            onClick={() => {
              setConfirming(false)
              onDeleteUnstarred()
            }}
          >
            Click again to delete {plural(summary.unstarred, 'sentence')}
          </button>
        ) : (
          <button className="btn ghost" onClick={() => setConfirming(true)}>
            Delete {summary.unstarred} unstarred {summary.unstarred === 1 ? 'sentence' : 'sentences'}
          </button>
        ))}
      <p className="hint">
        Everything is stored in this browser only. Voice clips take about 1–2 MB per sentence; star the ones you
        want to keep. Saved clips can be deleted from History → Clips.
      </p>
    </fieldset>
  )
}
