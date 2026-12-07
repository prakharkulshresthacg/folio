---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# Folio app shell (all views)

Scope: the whole Folio single-page app; first surface is Today. Visitor mode: Operate.
Audience and job: one university student studying from their own PDFs toward semester exams, at a laptop, often late at night.
Primary task on Today: see what is due and how ready each exam is, start a session in one click. Across the app: break a PDF down, ask it cited questions, practise (cards, quizzes, exams), plan to exam day.
Constraints: not cluttered (the user's one named anti-reference); every label readable without hover; works offline, Claude optional.
Memorable moment: each document's study print redrawing as you review.

## Direction contract

THESIS: Folio is a catalogue. Every document, card and exam is a numbered entry (FOL 003, 003.041), and each document's memory is drawn as one white hairline plot on matte black. It refuses the category default: white SaaS canvas, indigo accent, upload hero and chat box.

OWN-WORLD: Matte black ground, hairline white ink, graphite greys, industrial code colours (blue, yellow, red, grey, white) as the state strip: grey new, blue learning, yellow review, red lapsed, white mastered. Wide engraved caps for labels, a plain grotesk for reading, a wide mono for catalogue numbers and data. Square corners, 1px rules, outlined controls; the active item gains a red end-cap block. Labels always stay visible; colour only adds. A white-sleeve light theme mirrors it.

STORY: The student opens Today, sees what is due and each exam's readiness, starts a session in one click; drops a PDF, gets a page-cited breakdown, practises it, and watches its print fill in.

FIRST VIEWPORT: Left rail: Today, Library, Review, Practice, Ask, Planner, Focus, Progress, Settings; engine status at its foot. Header: date, search (Ctrl K), Add material. Left half: cards-due numeral at catalogue scale, Start session (primary), numbered due list, exam rows with countdown and state strip. Right half: the current document's study print, a polar hairline plot (one spoke per page, length = recall), owning the field beside its catalogue number and data readout.

FORM: Factory Catalog challenger (brand-identity-canon-saville-catalog-sleeve), adopted by the user over the assigned direction; seed: 67b540eab6212325. Signature move: the study print; focusing a spoke lifts it to double weight and decodes it (page, cards, recall), click opens that page. Motion: one slow draw-in traverse per plot, 150-200 ms state changes, none under reduced motion.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
