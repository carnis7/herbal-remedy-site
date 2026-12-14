# Mossy Hollow 🍄

A chat-style herbal remedy guide. Visitors describe what's troubling them, and the herbalist answers from **your own library of herbal books and documents**, with a direct answer, recommended remedies (how to use, why, cautions, source), alternative suggestions, and gentle everyday tips.

## Run it

Requires Node.js 20 or newer.

```bash
npm install
npm start            # http://localhost:3000
```

### Turn on the AI herbalist

Without credentials the site runs in **library-only mode**: it still searches your books and shows the best-matching entries, but doesn't write tailored advice. To turn on the AI (Claude):

```bash
ant auth login                 # or: export ANTHROPIC_API_KEY=sk-ant-...
npm start
```

Optional settings (environment variables):

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Port to serve on |
| `MOSSY_MODEL` | `claude-opus-5-5` | Claude model |
| `MOSSY_EFFORT` | `medium` | `low` is faster and cheaper, `high` is more thorough |
| `MOSSY_OFFLINE` | unset | Set to `1` to force library-only mode |

## Add your books

Drop files into `library/` (subfolders are fine). Supported: **PDF** (text-based, not scanned images), **Markdown** and **plain text**. Then restart, or call `POST /api/reload`.

- Headings (`# Title`, `## Chamomile`) help the most: each passage is labelled with its nearest heading, and that's what the site cites.
- Lines like `Traditionally used for:`, `How to use:` and `Cautions:` are picked up directly in library-only mode.
- Delete `library/sample/` once your own content is in. It is placeholder text written for this prototype.

## How it works

```
question ──► safety check (rules) ──► search library (BM25) ──► Claude, with the top passages ──► structured reply
                    │                                               │ (if unavailable)
                    └── urgent / crisis banner always shown          └──► library-only reply
```

- `server/library.js` reads and splits the documents, and ranks passages with BM25 plus a small everyday-words-to-herbal-terms synonym map ("tummy" → stomach, digestion).
- `server/advisor.js` asks Claude for a JSON answer (structured outputs) grounded in the retrieved passages, citing passage ids.
- `server/safety.js` flags emergencies (chest pain, trouble breathing, stroke signs, heavy bleeding, poisoning, fever in a baby, and more) and crisis language **before** the AI runs, so warnings show even when the AI is offline. In those cases remedies are hidden in library-only mode.
- `public/` is a plain HTML/CSS/JS front end; no build step.

## Safety notes

The disclaimer appears on every page. The prompt tells the model never to diagnose, never to suggest stopping prescribed medicine, never to claim cures for serious disease, and always to list cautions (interactions, pregnancy, children, allergies). Have a qualified herbalist or clinician review your library content and some sample answers before launching publicly.
