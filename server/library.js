// Loads the herbal books/documents in ./library, splits them into passages,
// and builds a small BM25 search index. No external services needed.
import fs from "node:fs/promises";
import path from "node:path";
import pdfParse from "pdf-parse/lib/pdf-parse.js";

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
  if (file.toLowerCase().endsWith(".pdf")) {
    const data = await pdfParse(await fs.readFile(file));
    return data.text;
  }
  return fs.readFile(file, "utf8");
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
    if (h) {
      flush();
      heading = h[1].trim();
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
        const text = await readText(file);
        const pieces = chunk(text, title);
        pieces.forEach((c, i) => {
          this.passages.push({
            id: `${this.passages.length}`,
            source: title,
            file: rel,
            heading: c.heading,
            text: c.text,
            tokens: tokenize(`${c.heading} ${c.heading} ${c.text}`),
            order: i,
          });
        });
        this.docs.push({ file: rel, title, passages: pieces.length, sample: rel.startsWith("sample") });
      } catch (err) {
        console.warn(`Could not read ${rel}: ${err.message}`);
      }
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
    return scored.slice(0, k).map(({ p, s }) => ({
      id: p.id, source: p.source, heading: p.heading, text: p.text, score: +s.toFixed(2),
    }));
  }

  stats() {
    return { documents: this.docs, passages: this.passages.length };
  }
}
