// Splits a book-style document (typically text pulled out of a PDF) into one
// section per contents-page entry, e.g. one section per plant, with page numbers.
// Returns null when the text doesn't look like a book with a contents page,
// so the caller can fall back to plain paragraph chunking.

const TOC_LINE = /^(.*?)\s*\.{4,}\s*(\d{1,4})\s*$/;
const SKIP_TITLES = /^(table of contents|contents|index|appendix|bibliography|references|about the authors?)$/i;
const PART_TARGET = 1400; // characters per passage inside a long section

const norm = (s) => s.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();

// Running headers look like "<book title>\n<page number>" at the top of every page.
function splitPages(lines) {
  const counts = new Map();
  for (let i = 0; i < lines.length - 1; i++) {
    const l = lines[i].trim();
    if (l && l.length < 120 && /^\d{1,4}$/.test(lines[i + 1].trim())) counts.set(l, (counts.get(l) || 0) + 1);
  }
  const [header, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] || [];
  if (!header || n < 10) return null;

  const pages = [];
  let cur = { num: 0, lines: [] };
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === header && /^\d{1,4}$/.test((lines[i + 1] || "").trim())) {
      pages.push(cur);
      cur = { num: +lines[i + 1].trim(), lines: [] };
      i++;
      continue;
    }
    if (lines[i].trim() === header) continue; // stray copies of the header
    cur.lines.push(lines[i]);
  }
  pages.push(cur);
  return pages;
}

function parseToc(lines) {
  const entries = [];
  let pending = "";
  for (const raw of lines.slice(0, 2000)) {
    const line = raw.trim();
    const m = line.match(TOC_LINE);
    if (m) {
      const title = `${pending} ${m[1]}`.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();
      pending = "";
      if (title) entries.push({ title, page: +m[2] });
    } else if (entries.length && line && line.length < 120 && !/^\d+$/.test(line)) {
      pending = line; // a title that wrapped onto two lines
    } else {
      pending = "";
    }
  }
  return entries.length >= 5 ? entries : null;
}

// Re-flow PDF line wraps into paragraphs.
function reflow(lines) {
  const paras = [];
  let buf = [];
  for (const l of lines) {
    const t = l.trim();
    if (!t) {
      if (buf.length) paras.push(buf.join(" "));
      buf = [];
      continue;
    }
    // Labelled sub-sections ("Medicinal Use:", "Warning:") start a new paragraph.
    if (/^[A-Z][A-Za-z ]{2,30}[:.] /.test(t) && buf.length) {
      paras.push(buf.join(" "));
      buf = [];
    }
    buf.push(t);
  }
  if (buf.length) paras.push(buf.join(" "));
  return paras.map((p) => p.replace(/(\w)- (\w)/g, "$1$2").replace(/\s+/g, " ").trim()).filter(Boolean);
}

function splitLong(p) {
  if (p.length <= PART_TARGET * 1.4) return [p];
  const out = [];
  let buf = "";
  for (const sentence of p.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [p]) {
    if (buf && buf.length + sentence.length > PART_TARGET) { out.push(buf.trim()); buf = ""; }
    buf += sentence;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function pack(paras) {
  const parts = [];
  let buf = "";
  for (const p of paras.flatMap(splitLong)) {
    if (buf && buf.length + p.length > PART_TARGET) {
      parts.push(buf);
      buf = "";
    }
    buf = buf ? `${buf}\n${p}` : p;
  }
  if (buf) parts.push(buf);
  return parts;
}

export function structureBook(text) {
  const lines = text.replace(/\r/g, "").split("\n");
  const pages = splitPages(lines);
  const toc = parseToc(lines);
  if (!pages || !toc) return null;

  // Flatten pages into one line list, remembering each line's page.
  const flat = [];
  for (const p of pages) for (const l of p.lines) flat.push({ page: p.num, text: l });
  const firstLineOfPage = new Map();
  flat.forEach((l, i) => { if (!firstLineOfPage.has(l.page)) firstLineOfPage.set(l.page, i); });

  // Find where each entry starts: the first line on its page that begins with
  // the entry's common name (the part before the first comma).
  let cursor = 0;
  const starts = [];
  const lastPage = pages[pages.length - 1].num;
  for (const e of toc) {
    let pageStart = firstLineOfPage.get(e.page);
    if (pageStart === undefined) continue;
    pageStart = Math.max(pageStart, cursor);
    const key = norm(e.title.split(/,|\(/)[0]).slice(0, 25);
    let idx = pageStart;
    for (let i = pageStart; i < flat.length && flat[i].page <= Math.min(e.page + 1, lastPage); i++) {
      if (key && norm(flat[i].text).startsWith(key)) { idx = i; break; }
    }
    starts.push({ ...e, idx });
    cursor = idx;
  }

  const sections = [];
  starts.forEach((s, k) => {
    if (SKIP_TITLES.test(s.title)) return;
    const end = k + 1 < starts.length ? starts[k + 1].idx : flat.length;
    const body = flat.slice(s.idx, end);
    if (!body.length) return;
    const paras = reflow(body.map((l) => l.text));
    // Drop the heading line itself if it just repeats the title.
    if (paras[0] && norm(paras[0]).length < norm(s.title).length + 5) paras.shift();
    if (paras.join(" ").length < 150) return; // a part heading with no text of its own
    const endPage = body[body.length - 1].page;
    const pageLabel = endPage > s.page ? `pp. ${s.page}-${endPage}` : `p. ${s.page}`;
    for (const part of pack(paras)) {
      sections.push({ heading: s.title, text: part, page: pageLabel });
    }
  });
  return sections.length ? sections : null;
}
