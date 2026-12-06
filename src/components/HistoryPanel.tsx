import { useState } from 'react'
import type { Capture } from '../lib/history'
import type { SavedClip } from '../lib/clips'

interface Props {
  captures: Capture[]
  clips: SavedClip[]
  currentId: string | null
  onOpen: (c: Capture) => void
  onDelete: (id: string) => void
  onToggleStar: (c: Capture) => void
  onOpenClip: (c: SavedClip) => void
  onDeleteClip: (id: string) => void
  onExportAnki: (which: 'starred' | 'all') => Promise<void>
}

const duration = (ms: number) => {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const when = (t: number) =>
  new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export function HistoryPanel({ captures, clips, currentId, onOpen, onDelete, onToggleStar, onOpenClip, onDeleteClip, onExportAnki }: Props) {
  const [ankiOpen, setAnkiOpen] = useState(false)
  const [ankiBusy, setAnkiBusy] = useState(false)
  const [ankiError, setAnkiError] = useState<string | null>(null)
  const starredCount = captures.filter((c) => c.starred).length
  const exportAnki = async (which: 'starred' | 'all') => {
    setAnkiBusy(true)
    setAnkiError(null)
    try {
      await onExportAnki(which)
      setAnkiOpen(false)
    } catch (err) {
      setAnkiError(`Couldn't make the deck: ${(err as Error).message}`)
    } finally {
      setAnkiBusy(false)
    }
  }
  const [view, setView] = useState<'sentences' | 'clips'>('sentences')
  const [starredOnly, setStarredOnly] = useState(false)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = captures.filter(
    (c) =>
      (!starredOnly || c.starred) &&
      (!q || c.text.toLowerCase().includes(q) || c.translation?.toLowerCase().includes(q)),
  )

  return (
    <div className="history">
      <div className="segmented">
        <button className={view === 'sentences' ? 'on' : undefined} onClick={() => setView('sentences')}>
          Sentences · {captures.length}
        </button>
        <button className={view === 'clips' ? 'on' : undefined} onClick={() => setView('clips')}>
          Clips · {clips.length}
        </button>
      </div>

      {view === 'clips' ? (
        <>
          {clips.length === 0 && (
            <p className="muted center">
              No saved clips yet. Open <b>Replay</b> while sharing, mark a start and end, and press <b>Save clip</b>.
            </p>
          )}
          <ul className="history-list">
            {clips.map((c) => (
              <li key={c.id} className="clip-item">
                <button className="history-item clip-row" onClick={() => onOpenClip(c)}>
                  <img src={c.thumbnail} alt="" />
                  <span>
                    <span className="history-text">{c.title}</span>
                    <span className="history-meta">
                      {duration(c.outTime - c.inTime)} · {when(c.createdAt)}
                    </span>
                  </span>
                </button>
                <div className="history-actions">
                  <button className="icon-btn" title="Delete" onClick={() => onDeleteClip(c.id)}>
                    🗑
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <div className="history-tools">
            <input
              type="search"
              placeholder="Search sentences or translations"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button className={`chip${starredOnly ? ' on' : ''}`} onClick={() => setStarredOnly(!starredOnly)}>
              ★ Starred
            </button>
            <button
              className={`chip${ankiOpen ? ' on' : ''}`}
              onClick={() => setAnkiOpen(!ankiOpen)}
              disabled={captures.length === 0}
              title="Make Anki flashcards from your sentences"
            >
              Export to Anki
            </button>
          </div>
          {ankiOpen && (
            <div className="anki-export">
              <div className="anki-buttons">
                <button className="btn primary" onClick={() => void exportAnki('starred')} disabled={ankiBusy || starredCount === 0}>
                  ★ Starred sentences · {starredCount}
                </button>
                <button className="btn ghost" onClick={() => void exportAnki('all')} disabled={ankiBusy}>
                  All sentences · {captures.length}
                </button>
              </div>
              <p className="hint">
                {ankiBusy
                  ? 'Making the deck…'
                  : 'Makes a deck file (.apkg) to open in Anki: each card shows the picture and sentence, then the furigana, translation and original voice line. Exporting again updates the same cards instead of duplicating them.'}
              </p>
              {ankiError && <p className="error-text">{ankiError}</p>}
            </div>
          )}
          {shown.length === 0 && (
            <p className="muted center">{captures.length === 0 ? 'Nothing captured yet.' : 'No matching sentences.'}</p>
          )}
          <ul className="history-list">
            {shown.map((c) => (
              <li key={c.id} className={c.id === currentId ? 'current' : undefined}>
                <button className="history-item" onClick={() => onOpen(c)}>
                  <span className="history-text" lang="ja">
                    {c.text || <i className="muted">(no text found)</i>}
                  </span>
                  {c.translation && <span className="history-translation">{c.translation}</span>}
                  <span className="history-meta">
                    {when(c.createdAt)}
                    {c.clip && ' · 🔊 voice'}
                  </span>
                </button>
                <div className="history-actions">
                  <button
                    className={`icon-btn${c.starred ? ' on' : ''}`}
                    title={c.starred ? 'Unstar' : 'Star to keep'}
                    onClick={() => onToggleStar(c)}
                  >
                    {c.starred ? '★' : '☆'}
                  </button>
                  <button className="icon-btn" title="Delete" onClick={() => onDelete(c.id)}>
                    🗑
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <p className="hint center">Unstarred sentences beyond the newest 300 are removed automatically.</p>
        </>
      )}
    </div>
  )
}
