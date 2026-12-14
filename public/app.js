const $ = (sel, el = document) => el.querySelector(sel);
const form = $("#ask-form");
const input = $("#question");
const button = $("#ask-btn");
const convo = $("#conversation");
const history = []; // [{role, content}] kept in the browser only

// ---- startup info: disclaimer + library status ----
fetch("/api/info")
  .then((r) => r.json())
  .then((info) => {
    $("#disclaimer-text").textContent = info.disclaimer;
    const cols = info.library.collections;
    const own = cols.filter((c) => !c.sample).length;
    $("#status").textContent =
      `Library: ${cols.length} source${cols.length === 1 ? "" : "s"}` +
      (own ? "" : " (sample content only)") +
      ` · ${info.ai ? "AI herbalist awake" : "library-only mode"}`;
  })
  .catch(() => {});

// ---- quick-pick charms ----
$("#charms").addEventListener("click", (e) => {
  if (!e.target.matches(".charm")) return;
  input.value = e.target.textContent;
  form.requestSubmit();
});

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const question = input.value.trim();
  if (!question || button.disabled) return;

  addUser(question);
  input.value = "";
  button.disabled = true;
  const wait = addThinking();

  try {
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Something went wrong in the hollow.");
    wait.remove();
    addReply(data);
    history.push({ role: "user", content: question });
    history.push({ role: "assistant", content: summarize(data) });
  } catch (err) {
    wait.remove();
    const p = document.createElement("p");
    p.className = "error";
    p.textContent = `${err.message} Please try again in a moment.`;
    convo.append(p);
  } finally {
    button.disabled = false;
    input.focus();
  }
});

function addUser(text) {
  const node = $("#tpl-user").content.cloneNode(true);
  $(".text", node).textContent = text;
  convo.append(node);
}

function addThinking() {
  const el = document.createElement("div");
  el.className = "thinking";
  const phrases = ["Gathering herbs…", "Leafing through the old books…", "Stirring the pot…"];
  el.innerHTML = `<span class="bubbles"><span></span><span></span><span></span></span><span class="label"></span>`;
  $(".label", el).textContent = phrases[Math.floor(Math.random() * phrases.length)];
  convo.append(el);
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  return el;
}

function addReply(data) {
  const node = $("#tpl-reply").content.cloneNode(true);
  const article = $(".reply", node);

  if (data.urgent) {
    const box = $(".urgent", node);
    box.hidden = false;
    $(".urgent-title", node).textContent = data.crisis
      ? "You matter. Please reach out for support now"
      : "Please seek medical help now";
    $(".urgent-text", node).textContent =
      data.urgent_reason || "What you describe may need urgent care. Call your local emergency number or see a doctor right away.";
  }

  $(".answer", node).textContent = data.answer;
  $(".follow-up", node).textContent = data.follow_up_question || "";

  const remedies = $(".remedies", node);
  for (const r of data.remedies || []) {
    const card = $("#tpl-remedy").content.cloneNode(true);
    $(".name", card).textContent = r.name;
    $(".how", card).textContent = r.how_to_use;
    if (r.why) $(".why", card).textContent = r.why;
    else { $(".why", card).remove(); $(".why-label", card).remove(); }
    $(".cautions", card).textContent = r.cautions;
    renderSources($(".sources", card), r.sources, data.sources);
    remedies.append(card);
  }

  fillList($(".alternatives", node), data.alternatives, (li, a) => {
    const b = document.createElement("strong");
    b.textContent = a.name;
    li.append(b, a.note ? ` · ${a.note}` : "");
  });
  fillList($(".tips", node), data.lifestyle_tips, (li, t) => (li.textContent = t));

  if (data.mode === "library") {
    const note = $(".mode-note", node);
    note.hidden = false;
    note.textContent = "Library-only mode: these are direct matches from the books, without the AI herbalist's advice.";
  }

  convo.append(node);
  article.scrollIntoView({ behavior: "smooth", block: "start" });
}

// "From: Book › Entry (p. 59)", linking to the web page when there is one.
function renderSources(el, ids, lookup) {
  const seen = new Set();
  const cites = (ids || []).map((id) => lookup?.[id]).filter((c) => {
    const key = c && `${c.source}|${c.heading}`;
    return c && !seen.has(key) && seen.add(key);
  });
  if (!cites.length) return;
  el.append("From: ");
  cites.forEach((c, i) => {
    if (i) el.append("; ");
    const label = `${c.source} › ${c.heading}${c.page ? ` (${c.page})` : ""}`;
    if (c.url) {
      const a = document.createElement("a");
      a.href = c.url;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = label;
      el.append(a);
    } else {
      el.append(label);
    }
  });
}

function fillList(section, items, render) {
  if (!items?.length) return;
  section.hidden = false;
  const ul = $("ul", section);
  for (const item of items) {
    const li = document.createElement("li");
    render(li, item);
    ul.append(li);
  }
}

// Short text version of a reply, sent back as context for follow-up questions.
function summarize(d) {
  const names = (d.remedies || []).map((r) => r.name).join(", ");
  return `${d.answer}${names ? ` Suggested: ${names}.` : ""}`;
}
