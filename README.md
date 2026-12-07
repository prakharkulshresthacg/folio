# Folio

A study workspace that runs in your browser. Add PDFs, lecture notes or a recorded lecture, and Folio turns them into everything you need to learn them.

## Run it

```
npm install
npm run dev
```

Open http://localhost:5180. A short sample reading is already in the library to try things on.

## What it does

- **Library**: drop in PDFs (up to 200 MB), text, Markdown, subtitles, paste notes, or record a lecture with live transcription. Every document gets a catalogue number (FOL 001).
- **Breakdown**: summary, sections with key points, a glossary and likely exam questions, each linked to its page.
- **Ask**: chat with one document or your whole library. Every answer cites the page it comes from. Tutor, simple and exam-coach modes. Photos of problems when Claude is on.
- **Flashcards**: generated or written by hand, cloze cards, scheduled with FSRS spaced repetition. Anki and CSV export. Select any sentence while reading to make a card or get an explanation.
- **Practice**: quizzes (multiple choice, true/false, fill the blank, written answers with grading), timed practice exams across documents, a match game, and one click to turn mistakes into flashcards.
- **Notes, mind map, audio overview, teach-back**: Cornell notes and outlines, a clickable concept map, a two-host audio overview read by your device's voices, and a score for explaining a concept in your own words.
- **Planner**: add exam dates and get a day-by-day plan with readiness projected to exam morning.
- **Focus**: a timer that keeps running across screens, with brown, pink or rain noise.
- **Progress**: streak, review heatmap, due forecast, minutes against your daily goal, recall per document.

## AI engine

Everything works offline and free, on your device. For deeper results, paste a Claude API key in **Settings** (create one at console.anthropic.com). The key is stored only in this browser and requests go straight to Anthropic. If a Claude request fails, Folio falls back to the offline result and says so.

## Your data

Stored in this browser (IndexedDB). Use **Settings → Download backup** to move it to another browser or keep a copy.

## Scripts

- `npm run dev`: development server on port 5180
- `npm run build`: typecheck and production build into `dist/`
- `npm run typecheck`
- `npx tsx --test tests/offline.test.ts`: offline engine tests
