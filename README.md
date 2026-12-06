# JP Lens · 日本語レンズ

Learn Japanese from the games, anime and videos you're already watching. Share your screen with the
web app, draw a box around some Japanese text, and JP Lens reads it and shows:

- **Furigana** over every kanji
- **A translation** of the sentence (English, Korean, Chinese, Spanish, French, German, and more)
- **Word-by-word breakdown**: tap any word for its reading, dictionary form, meanings, JLPT level,
  pitch accent, and the meaning and readings of each kanji
- **Read aloud** with text-to-speech, with volume and speed sliders
- **The original voice line**: when you share a tab or your screen with audio, the audio around each
  capture is saved with the sentence in full quality, and you can replay it, slowed down too. The app picks
  out the spoken line for you, and the ✂ button lets you trim it on a waveform
- **Instant replay**: keeps a rolling recording of the last 30 seconds (adjustable from 5 seconds to 2 minutes,
  or off) so you can rewind a cutscene you can't replay, read text from any moment, and save clips
- **History** of everything you've captured, with search and stars, and how much space it all uses
- **Anki export**: turn starred (or all) sentences into flashcards with the picture, furigana, translation
  and original voice line. Exporting again updates the same cards
- **Download clips** from the replay as video files

**Try it:** https://codedcurry.github.io/jp-lens/

## How to use it

1. Click **Share a screen** and pick a game window, a browser tab, or your whole screen.
   To keep the original audio, share a **Chrome tab** with *Share tab audio* ticked, or your
   **entire screen** with *Share system audio* on. Windows can't be shared with audio.
2. Drag a box around the text. Drag inside the box to move it, or drag its handles to resize it.
3. Press **Capture** (or <kbd>C</kbd>). For subtitles and dialogue that keep changing, turn on
   **Auto**: JP Lens re-reads the box whenever the text changes.
4. Tap words to look them up. <kbd>R</kbd> reads the sentence aloud and <kbd>O</kbd> plays the
   original voice.

If the text is misread, click ✎ to fix it, or try another **Text layout** or **Image cleanup** option
in Settings. A tight box around just the text works best.

Works best in Chrome or Edge on a desktop. Edge has the most natural-sounding Japanese voices.

## Privacy

Text recognition runs in your browser, and the shared screen never leaves your computer. Only
the recognized text is sent out: to Google Translate (or MyMemory as a fallback) for the translation,
and to [Jotoba](https://jotoba.de) for dictionary lookups. History is stored in your browser only.

## Running it locally

```bash
npm install
npm run dev
```

Then open the URL it prints. `npm run build` makes a static site in `dist/`.

### Tests

- `npm test` runs the unit tests (audio clip logic, replay settings, text direction).
- `npm run e2e` builds the site and runs the browser tests in headless Chrome or Edge: reading subtitles
  and manga, instant replay, voice clips and the clip editor. Add a name to run just one, e.g.
  `npm run e2e -- replay`. Set `CHROME_PATH` if your browser isn't found. Screenshots go to `e2e/output/`.
- The Anki export test also imports the decks with the official Anki library when `ANKI_PYTHON` points to a
  Python that has it (`pip install anki`); otherwise that step is skipped.

## Built with

- [Tesseract.js](https://github.com/naptha/tesseract.js) for reading Japanese text from the screen
- [kuromoji.js](https://github.com/takuyaa/kuromoji.js) for splitting sentences into words with readings
- [Jotoba](https://jotoba.de) for definitions, pitch accent and kanji (from JMdict and KANJIDIC)
- React, TypeScript and Vite
