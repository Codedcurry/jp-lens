import { useState } from 'react'
import type { Capture } from '../lib/history'

interface Props {
  captures: Capture[]
  currentId: string | null
  onOpen: (c: Capture) => void
  onDelete: (id: string) => void
  onToggleStar: (c: Capture) => void
}

export function HistoryPanel({ captures, currentId, onOpen, onDelete, onToggleStar }: Props) {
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
      </div>
      {shown.length === 0 && (
        <p className="muted center">
          {captures.length === 0 ? 'Nothing captured yet.' : 'No matching sentences.'}
        </p>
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
                {new Date(c.createdAt).toLocaleString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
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
    </div>
  )
}
