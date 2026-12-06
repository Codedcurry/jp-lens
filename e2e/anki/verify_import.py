"""Imports .apkg files into a fresh collection with the official Anki library and prints what Anki sees.

Usage: python verify_import.py deck.apkg [deck2.apkg ...]   (needs `pip install anki`)
Each file is imported in order into the same collection, so importing a file twice shows
whether notes are updated rather than duplicated.
"""

import json
import os
import sys
import tempfile

from anki.collection import Collection, ImportAnkiPackageOptions, ImportAnkiPackageRequest


def main() -> None:
    folder = tempfile.mkdtemp(prefix="jp-lens-anki-")
    col = Collection(os.path.join(folder, "collection.anki2"))
    imports = []
    for path in sys.argv[1:]:
        col.import_anki_package(
            ImportAnkiPackageRequest(package_path=os.path.abspath(path), options=ImportAnkiPackageOptions())
        )
        imports.append(len(col.find_notes("")))
    notes = []
    for nid in col.find_notes(""):
        note = col.get_note(nid)
        card = note.cards()[0]
        notes.append(
            {
                "notetype": note.note_type()["name"],
                "fields": dict(note.items()),
                "deck": col.decks.name(card.did),
                "question": card.question(),
                "answer": card.answer(),
            }
        )
    media_dir = col.media.dir()
    result = {
        "notes_after_each_import": imports,
        "notes": notes,
        "media": sorted(os.listdir(media_dir)),
        "media_sizes": {name: os.path.getsize(os.path.join(media_dir, name)) for name in os.listdir(media_dir)},
    }
    col.close()
    sys.stdout.reconfigure(encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
