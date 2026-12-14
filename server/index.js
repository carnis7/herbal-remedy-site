import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { Library } from "./library.js";
import { checkUrgent, DISCLAIMER } from "./safety.js";
import { aiAvailable, askClaude, libraryOnlyAnswer, markAuthFailed } from "./advisor.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const PORT = process.env.PORT || 3000;

const library = await new Library(path.join(root, "library")).load();
console.log(`Library: ${library.stats().collections.map((c) => `${c.name} (${c.passages})`).join(", ")}`);

const app = express();
app.use(express.json({ limit: "64kb" }));
app.use(express.static(path.join(root, "public")));

app.get("/api/info", (_req, res) => {
  res.json({ disclaimer: DISCLAIMER, ai: aiAvailable(), library: library.stats() });
});

// Re-read the library folder after adding new books (no restart needed).
app.post("/api/reload", async (_req, res) => {
  await library.load();
  res.json(library.stats());
});

app.post("/api/ask", async (req, res) => {
  const question = String(req.body?.question || "").trim().slice(0, 2000);
  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  if (!question) return res.status(400).json({ error: "Tell the herbalist what's troubling you." });

  const safety = checkUrgent(question);
  // Search with recent user turns too, so follow-ups like "what about for kids?" keep context.
  // Follow-ups like "is that safe for kids?" borrow the previous question's topic.
  const recentUser = history.filter((t) => t.role === "user").slice(-1).map((t) => t.content).join(" ");
  let passages = library.search(question, 8);
  const followUp = /\b(it|that|this|those|these|them|instead|also|else|kids?|child(ren)?|pregnan\w*|dose|how much|how long)\b/i.test(question);
  if (recentUser && (followUp || passages.length === 0)) {
    passages = library.search(`${question} ${question} ${recentUser}`, 8);
  }
  const sources = Object.fromEntries(
    passages.map((p) => [p.id, { source: p.source, heading: p.heading, page: p.page, url: p.url }])
  );

  let reply;
  let mode = "ai";
  try {
    if (!aiAvailable()) throw Object.assign(new Error("offline"), { offline: true });
    reply = await askClaude({ question, history, passages });
  } catch (err) {
    if (!err.offline) {
      if (err instanceof Anthropic.AuthenticationError) {
        markAuthFailed();
        console.warn("Claude: credentials rejected, switching to library-only mode");
      }
      else if (err instanceof Anthropic.RateLimitError) console.warn("Claude: rate limited, using library-only mode");
      else console.warn("Claude error, using library-only mode:", err.message);
    }
    reply = libraryOnlyAnswer({ passages });
    mode = "library";
  }

  // The rule-based check always wins: if it fired, the reply is urgent.
  if (safety) {
    reply.urgent = true;
    reply.urgent_reason = [safety.reasons.join(" "), reply.urgent_reason].filter(Boolean).join(" ");
    if (safety.level === "crisis" || mode === "library") {
      // Without the AI to judge context, don't show remedies next to an emergency.
      Object.assign(reply, {
        answer: safety.level === "crisis"
          ? "I'm really glad you told me. Herbs aren't the right help for this, but people are, and they want to hear from you."
          : "This sounds like it could be serious, so please get medical help first. Once you're safe and checked over, come back to the hollow and we can talk about gentle support for recovery.",
        remedies: [], alternatives: [], lifestyle_tips: [], follow_up_question: "",
      });
    }
  }
  res.json({ ...reply, crisis: safety?.level === "crisis", mode, sources });
});

app.listen(PORT, () => console.log(`Mossy Hollow is open at http://localhost:${PORT}`));
