// Loads the herbal books/documents in ./library, splits them into passages,
// and builds a small BM25 search index. No external services needed.
import fs from "node:fs/promises";
import path from "node:path";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { structureBook } from "./book.js";

const SUPPORTED = new Set([".md", ".txt", ".pdf"]);
const CHUNK_TARGET = 900; // characters per passage, roughly
const STOPWORDS = new Set(
  ("a an and are as at be but by for from has have i if in into is it its me my of on or " +
    "so that the their them then there these they this to was what when which who will with " +
    "you your can do does how should about any some get got also very just am been being " +
    "after before off over feel feeling felt like really since day days week weeks lot bit keep").split(" ")
);

// Map everyday words onto the vocabulary herbals tend to use.
const SYNONYMS = {
  tummy: ["stomach", "digestion"], stomachache: ["stomach", "indigestion"],
  belly: ["stomach", "digestion"], throwing: ["nausea", "vomiting"], puke: ["nausea", "vomiting"],
  sick: ["nausea", "cold"], queasy: ["nausea"], heartburn: ["indigestion", "reflux"],
  gas: ["bloating", "flatulence"], bloated: ["bloating"], constipated: ["constipation"],
  sleep: ["insomnia", "sleep"], sleeping: ["insomnia", "sleep"], awake: ["insomnia"],
  anxious: ["anxiety", "stress", "nervous"], stressed: ["stress", "anxiety"], worried: ["anxiety"],
  sad: ["mood", "low"], tired: ["fatigue"], exhausted: ["fatigue"], weak: ["fatigue", "anemia"],
  cut: ["wound", "cuts"], scrape: ["wound", "graze"], scraped: ["wound", "graze"], grazed: ["wound", "graze"],
  fell: ["injury"], knee: ["joint"], bitten: ["bite"], scratch: ["wound"], bruised: ["bruise", "bruising"],
  burned: ["burn", "burns"], sunburn: ["burn", "sunburn"], sprained: ["sprain"], twisted: ["sprain"],
  sore: ["pain", "sore"], ache: ["pain"], aching: ["pain"], hurts: ["pain"],
  headache: ["headache", "tension"], migraine: ["headache", "migraine"],
  cough: ["cough"], coughing: ["cough"], flu: ["influenza", "cold"], sniffles: ["cold", "congestion"],
  stuffy: ["congestion"], throat: ["throat", "sore"], fever: ["fever"],
  cramps: ["cramps", "menstrual"], period: ["menstrual"], joints: ["joint", "arthritis"],
  stiff: ["joint", "inflammation"], swollen: ["swelling", "inflammation"], itchy: ["itch", "skin"],
  rash: ["skin", "rash"], pimples: ["acne", "skin"], bones: ["bone"],
  vitamin: ["vitamin", "deficiency"], deficient: ["deficiency"], pale: ["anemia", "iron"],
};

function stem(w) {
  // Tiny, forgiving stemmer: enough to match "herbs"/"herb", "bruised"/"bruise".
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("es") && !w.endsWith("ses")) w = w.slice(0, -1);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith("e")) w = w.slice(0, -1);
  return w;
}

export function tokenize(text, { expand = false } = {}) {
  const words = text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9\s-]/g, " ").split(/[\s-]+/);
  const out = [];
  for (const w of words) {
    if (!w || w.length < 2 || STOPWORDS.has(w)) continue;
    out.push(stem(w));
    if (expand && SYNONYMS[w]) out.push(...SYNONYMS[w].map(stem));
  }
  return out;
}

async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...(await walk(p)));
    else if (SUPPORTED.has(path.extname(e.name).toLowerCase())) files.push(p);
  }
  return files;
}

async function readText(file) {
  const raw = file.toLowerCase().endsWith(".pdf")
    ? (await pdfParse(await fs.readFile(file))).text
    : await fs.readFile(file, "utf8");
  // PDFs often carry soft hyphens and stray control characters inside words.
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u00ad\ufffd\ufffe]/g, "");
}

// Plain-text herbals often mark entries with an unindented ALL-CAPS line,
// e.g. "ASTRAGALUS MEMBRANACEUS  (Huang-Chi)".
function isCapsHeading(line) {
  if (!line || /^\s/.test(line) || line.length > 90) return false;
  const letters = line.replace(/\([^)]*\)/g, "").replace(/[^A-Za-z]/g, "");
  if (letters.length < 4) return false;
  const upper = letters.replace(/[^A-Z]/g, "").length;
  return upper / letters.length > 0.9 && !/[.:;,]\s*$/.test(line.trim());
}

function titleCase(s) {
  return s.replace(/\s+/g, " ").replace(/\b([A-Z])([A-Z']+)\b/g, (_, a, b) => a + b.toLowerCase());
}

// Split on headings/blank lines, then pack paragraphs into ~CHUNK_TARGET passages.
// Each passage remembers the nearest heading so answers can cite "Book › Section".
function chunk(text, title) {
  const lines = text.replace(/\r/g, "").split("\n");
  const chunks = [];
  let heading = title;
  let buf = [];
  const flush = () => {
    const body = buf.join("\n").trim();
    if (body.length > 40) chunks.push({ heading, text: body });
    buf = [];
  };
  for (const line of lines) {
    const h = line.match(/^#{1,4}\s+(.*)/);
    if (h || isCapsHeading(line)) {
      flush();
      heading = h ? h[1].trim() : titleCase(line.trim());
      if (!h) buf.push(line); // keep the entry name in the passage text too
      continue;
    }
    buf.push(line);
    if (buf.join("\n").length > CHUNK_TARGET && line.trim() === "") flush();
    else if (buf.join("\n").length > CHUNK_TARGET * 1.6) flush();
  }
  flush();
  return chunks;
}

export class Library {
  constructor(root) {
    this.root = root;
    this.passages = [];
    this.docs = [];
  }

  async load() {
    const files = await walk(this.root);
    this.passages = [];
    this.docs = [];
    for (const file of files) {
      const rel = path.relative(this.root, file);
      const title = path.basename(file).replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      try {
        let text = await readText(file);
        // Imported web pages start with "Source-URL: ..." and "Title: ..." lines.
        let url = null;
        let docTitle = title;
        const meta = text.match(/^Source-URL: (\S+)\n(?:Title: (.*)\n)?/);
        if (meta) {
          url = meta[1];
          if (meta[2]) docTitle = meta[2].trim();
          text = text.slice(meta[0].length);
        }
        // Web pages: one entry per page, so their sub-headings stay as plain text.
        if (url) text = text.replace(/^#{1,4} /gm, "");
        const pieces = (!url && structureBook(text)) || chunk(text, docTitle);
        pieces.forEach((c, i) => {
          this.passages.push({
            id: `${this.passages.length}`,
            source: docTitle,
            file: rel,
            url,
            page: c.page || null,
            heading: c.heading,
            text: c.text,
            tokens: tokenize(`${c.heading} ${c.heading} ${c.text}`),
            order: i,
          });
        });
        this.docs.push({ file: rel, title: docTitle, url, passages: pieces.length, sample: rel.startsWith("sample") });
      } catch (err) {
        console.warn(`Could not read ${rel}: ${err.message}`);
      }
    }
    // The sample placeholder only fills in until real books are added.
    if (this.docs.some((d) => !d.sample)) {
      this.passages = this.passages.filter((p) => !p.file.startsWith("sample"));
      this.passages.forEach((p, i) => (p.id = `${i}`));
      this.docs = this.docs.filter((d) => !d.sample);
    }
    this.#index();
    return this;
  }

  #index() {
    this.df = new Map();
    let total = 0;
    for (const p of this.passages) {
      total += p.tokens.length;
      p.tf = new Map();
      for (const t of p.tokens) p.tf.set(t, (p.tf.get(t) || 0) + 1);
      for (const t of p.tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
    }
    this.avgLen = total / Math.max(1, this.passages.length);
  }

  // BM25 ranking. Returns the top passages with scores.
  search(query, k = 8) {
    const q = [...new Set(tokenize(query, { expand: true }))];
    const N = this.passages.length;
    const k1 = 1.4, b = 0.75;
    const scored = [];
    for (const p of this.passages) {
      let s = 0;
      for (const t of q) {
        const f = p.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t);
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * p.tokens.length) / this.avgLen)));
      }
      if (s > 0) scored.push({ p, s });
    }
    scored.sort((a, b2) => b2.s - a.s);
    // At most 2 passages per entry, so one long entry can't crowd out the rest.
    const perEntry = new Map();
    const picked = scored.filter(({ p }) => {
      const key = `${p.file}|${p.heading}`;
      perEntry.set(key, (perEntry.get(key) || 0) + 1);
      return perEntry.get(key) <= 2;
    });
    return picked.slice(0, k).map(({ p, s }) => ({
      id: p.id, source: p.source, heading: p.heading, page: p.page, url: p.url, text: p.text, score: +s.toFixed(2),
    }));
  }

  stats() {
    // Group imported web pages by site so the list stays readable.
    const groups = new Map();
    for (const d of this.docs) {
      const parts = d.file.split(/[\\/]/);
      const key = parts[0] === "web" && parts.length > 2 ? `web/${parts[1]}` : d.file;
      const g = groups.get(key) || { name: parts[0] === "web" ? parts[1] : d.title, documents: 0, passages: 0, sample: d.sample, web: parts[0] === "web" };
      g.documents += 1;
      g.passages += d.passages;
      groups.set(key, g);
    }
    return { collections: [...groups.values()], passages: this.passages.length };
  }
}
