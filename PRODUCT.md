# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React + TypeScript + Vite (the user accepted the recommendation). Single-page app, runs locally with `npm run dev`, builds to static files that any static host can serve. No backend.

## Users

One university student (the owner) studying from lectures, slide decks, textbook PDFs and research papers toward semester exams. Sessions happen at a desk on a laptop, often late, sometimes in short gaps between classes.

## Product Purpose

An AI study workspace that turns the student's own material into understanding and recall: break a PDF down, ask it questions, then practise it (flashcards, quizzes, exams) on a schedule until the exam. Success means the student opens it daily, studies from their real files, and walks into the exam having actively recalled every important idea at least once.

## Positioning

Local-first and bring-your-own-key. Every tool works offline with a built-in engine, no account and no subscription; pasting a Claude API key upgrades the same tools to full generative AI. Files stay in the browser; with a key they go only to Anthropic. Everything generated traces back to a page of the source, so the student can always check the original.

## Operating Context

- Inputs: PDFs (primary), pasted text and notes, lecture transcripts, recorded speech.
- Loop per document: read and break down, ask questions, extract cards and questions, practise, review on a spaced schedule, track readiness before an exam date.
- Daily ritual: open, see what is due today, clear reviews, do a focused session.

## Capabilities and Constraints

- AI engine: built-in offline engine for every feature, optional Claude API key (stored only in the browser) for generative quality. Default model `claude-opus-5-5`; the user can switch models.
- All data stored locally in the browser (IndexedDB), with export and import for backup.
- No accounts, sync, sharing or payments.

## Brand Commitments

- Name: **Folio** (chosen by the user).
- The user's stated anti-reference: a cluttered screen where many features fight for space.

## Evidence on Hand

No real users, testimonials, metrics or pricing exist. Never invent them. Demo or sample study material may be authored for first-run, labelled as sample content.

## Product Principles

1. Own material first: everything starts from the student's file and cites its page.
2. Recall over reading: every view leads toward active practice, not passive summaries.
3. Works with zero setup: no key, no account, no network required to be useful.
4. One calm workspace: many tools, one place, nothing competing for attention.
5. Honest AI: say when the offline engine is answering and when Claude is.

## Accessibility & Inclusion

Keyboard-first study flows (reviews, quizzes and navigation fully operable from the keyboard), readable at long sessions, reduced-motion respected. No specific standard was named; target WCAG 2.2 AA.
