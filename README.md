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

- **Books with a contents page** (like most PDFs) are split automatically into one section per contents entry, e.g. one per plant, and cited with page numbers ("The Lost Book of Herbal Remedies › Chamomile (pp. 59-62)").
- **Copyrighted books go in `library/private/`.** That folder is git-ignored, so the book never ends up in the public repository. Copy it onto your server separately.
- Markdown headings (`## Chamomile`) and unindented ALL-CAPS lines in plain text are used as entry names.
- `library/sample/` is placeholder text. It is ignored automatically once any real book is present.

## Add websites

Web sources are listed in `library/sources.json`, and downloaded with:

```bash
npm run import-web              # downloads anything new (first run of A Modern Herbal takes ~30-40 min)
npm run import-web -- --refresh # downloads everything again
```

Pages are saved as text in `library/web/` (git-ignored) and cited with a link back to the original page. Each source has a `start` page, a `follow` pattern for links to crawl, and a `save` pattern for pages to keep. Currently:

| Source | Status |
|---|---|
| A Modern Herbal (Grieve) on botanical.com | Imports (~800 herb pages) |
| Michael Moore's Clinical Herb Manuals (swsbm.com) | Imports (5 manuals; the author allows free non-commercial sharing) |
| NCBI Bookshelf, *Herbal Medicine: Biomolecular and Clinical Aspects* | **Blocked**: NCBI shows a browser check to automated downloads. Save the chapter as a PDF from your browser and put it in `library/private/`. |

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
