// Downloads the web sources listed in library/sources.json into library/web/
// as plain text, so the library can search them like any other document.
//
//   npm run import-web             # fetch anything not downloaded yet
//   npm run import-web -- --refresh   # re-download everything
//
// Each source: { name, start, follow?, save?, maxPages?, titles? }
//   start    first page to read
//   follow   regex: links matching it are visited too
//   save     regex: pages matching it are saved (default: every visited page)
//   titles   optional { "file.txt": "Nice title" } for plain-text files
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as cheerio from "cheerio";

const here = path.dirname(fileURLToPath(import.meta.url));
const libraryDir = path.resolve(here, "..", "library");
const outDir = path.join(libraryDir, "web");
const refresh = process.argv.includes("--refresh");
const limitArg = process.argv.find((a) => a.startsWith("--limit="));
const LIMIT = limitArg ? +limitArg.split("=")[1] : Infinity; // for quick tests
const DELAY_MS = 700; // be polite to small sites
const UA = "Mozilla/5.0 (compatible; herbal-library-importer)";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fileFor(url) {
  const u = new URL(url);
  const slug = (u.pathname.replace(/^\/+|\/+$/g, "") || "index").replace(/[^a-zA-Z0-9._-]+/g, "_");
  return path.join(outDir, u.hostname.replace(/^www\./, ""), slug.replace(/\.(html?|txt)$/i, "") + ".txt");
}

async function exists(p) {
  return fs.access(p).then(() => true, () => false);
}

function htmlToText(html) {
  const $ = cheerio.load(html);
  $("script, style, noscript, nav, header, footer, iframe, form, img").remove();
  const title = ($("h1").first().text() || $("title").text() || "").replace(/\s+/g, " ").trim();
  $("h1, h2, h3, h4").each((_, el) => {
    const t = $(el).text().replace(/\s+/g, " ").trim();
    $(el).replaceWith(t ? `\n\n## ${t}\n\n` : "");
  });
  $("br").replaceWith("\n");
  $("p, div, li, tr, dd, dt, blockquote, section, article").each((_, el) => {
    $(el).prepend("\n").append("\n");
  });
  const text = $("body").text()
    .replace(/\r/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}

function links(html, base) {
  const $ = cheerio.load(html);
  const out = new Set();
  $("a[href]").each((_, a) => {
    try {
      const u = new URL($(a).attr("href"), base);
      u.hash = "";
      out.add(u.href);
    } catch {}
  });
  return [...out];
}

async function importSource(src) {
  const follow = src.follow ? new RegExp(src.follow, "i") : null;
  const save = src.save ? new RegExp(src.save, "i") : null;
  const max = Math.min(src.maxPages || 200, LIMIT);
  const queue = [src.start];
  const seen = new Set(queue);
  let visited = 0, saved = 0, skipped = 0, failed = 0;

  while (queue.length && visited < max) {
    const url = queue.shift();
    const target = fileFor(url);
    const shouldSave = !save || save.test(url);
    // Pages already downloaded are skipped (index pages are always re-read for links).
    if (shouldSave && !refresh && (await exists(target))) {
      skipped++;
      continue;
    }
    visited++;
    let res;
    try {
      res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,text/plain,*/*" } });
    } catch (err) {
      console.warn(`  ✗ ${url}: ${err.message}`);
      failed++;
      continue;
    }
    if (!res.ok) {
      console.warn(`  ✗ ${url}: HTTP ${res.status}`);
      failed++;
      await sleep(DELAY_MS);
      continue;
    }
    const type = res.headers.get("content-type") || "";
    const body = await res.text();

    if (/Checking your browser|reCAPTCHA|captcha/i.test(body.slice(0, 5000)) && type.includes("html")) {
      console.warn(`  ✗ ${url}: the site blocks automated downloads (browser check).` +
        ` Save the page as PDF from your browser and put it in library/ instead.`);
      failed++;
      continue;
    }

    if (type.includes("html")) {
      if (follow) {
        for (const link of links(body, url)) {
          if (follow.test(link) && !seen.has(link)) {
            seen.add(link);
            queue.push(link);
          }
        }
      }
      if (shouldSave) {
        const { title, text } = htmlToText(body);
        if (text.length > 200) {
          await write(target, url, title || src.name, text);
          saved++;
        }
      }
    } else if (shouldSave) {
      const fileName = new URL(url).pathname.split("/").pop();
      const title = `${src.name.split(" (")[0]}: ${src.titles?.[fileName] || textTitle(body)}`;
      await write(target, url, title, body.replace(/\r/g, ""));
      saved++;
    }
    await sleep(DELAY_MS);
  }
  console.log(`  ${saved} saved, ${skipped} already had, ${failed} failed`);
}

// Plain-text manuals: use the first ALL-CAPS title line, e.g. "HERBAL MATERIA MEDICA 5.0".
export function textTitle(body) {
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 40);
  const caps = lines.find((l) => {
    const letters = l.replace(/[^A-Za-z]/g, "");
    return letters.length >= 8 && letters === letters.toUpperCase() && !/^NOTE\b/.test(l);
  });
  const t = (caps || lines[0] || "").replace(/[<>=*_~]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return caps ? t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : t;
}

async function write(file, url, title, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `Source-URL: ${url}\nTitle: ${title.replace(/\n/g, " ")}\n${text}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

async function main() {
const sources = JSON.parse(await fs.readFile(path.join(libraryDir, "sources.json"), "utf8"));
for (const src of sources) {
  console.log(`\n${src.name}`);
  await importSource(src);
}
console.log("\nDone. Restart the server (or POST /api/reload) to use the new pages.");
}
