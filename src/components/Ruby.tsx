import type { RubyPart } from '../lib/japanese'

/** Text with furigana over the kanji parts. */
export function Ruby({ parts }: { parts: RubyPart[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.ruby ? (
          <ruby key={i}>
            {p.text}
            <rt>{p.ruby}</rt>
          </ruby>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  )
}
