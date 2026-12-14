// Turns a user's question + retrieved library passages into a structured answer.
// Uses Claude when credentials are available; otherwise falls back to a simple
// "library-only" answer built straight from the best-matching passages.
import Anthropic from "@anthropic-ai/sdk";
import { existsSync } from "node:fs";
import path from "node:path";

const MODEL = process.env.MOSSY_MODEL || "claude-opus-5-5";
const EFFORT = process.env.MOSSY_EFFORT || "medium"; // low | medium | high

const SYSTEM = `You are the herbalist of Mossy Hollow, a warm, grounded green-witch guide to traditional herbal remedies and natural healing.

How to answer:
- Base every recommendation on the LIBRARY PASSAGES provided in the user turn. Cite the passage ids you used in each remedy's "sources". If the library doesn't cover something, say so plainly in the answer, and only then add widely accepted general knowledge, marked as such in "why" (e.g. "General knowledge:").
- Answer the person's actual question first, directly, in 2-5 short sentences in "answer". Be kind and practical, lightly whimsical in tone, never preachy.
- In "remedies", give the 1-3 best-fitting herbal or natural remedies, each with how to prepare/use it, why it helps, and its cautions (interactions, pregnancy/breastfeeding, children, allergies, conditions). Never omit known cautions.
- In "alternatives", give 2-4 other options worth considering (other herbs, foods, simple practices) with a one-line note each.
- "lifestyle_tips": 0-3 short, gentle everyday tips. "follow_up_question": one question that would help you tailor advice (or empty string).
- Never diagnose, never tell anyone to stop or replace prescribed medicine, and never promise a cure. Do not claim herbs treat cancer, serious infections, diabetes, heart disease or other serious conditions; for those, support alongside proper medical care only.
- Set "urgent" true and explain in "urgent_reason" if the symptoms described could be an emergency or need prompt medical care (e.g. chest pain, trouble breathing, signs of stroke, severe bleeding, high fever in a baby, suicidal thoughts). When urgent, the answer should lead with getting help now; remedies may be empty.
- If the message isn't about health, herbs or natural healing, gently steer back and leave remedies empty.
- Use plain text inside fields (no markdown headings). Keep the whole reply readable on a phone.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["urgent", "urgent_reason", "answer", "remedies", "alternatives", "lifestyle_tips", "follow_up_question"],
  properties: {
    urgent: { type: "boolean" },
    urgent_reason: { type: "string" },
    answer: { type: "string" },
    remedies: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "how_to_use", "why", "cautions", "sources"],
        properties: {
          name: { type: "string" },
          how_to_use: { type: "string" },
          why: { type: "string" },
          cautions: { type: "string" },
          sources: { type: "array", items: { type: "string" } },
        },
      },
    },
    alternatives: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "note"],
        properties: { name: { type: "string" }, note: { type: "string" } },
      },
    },
    lifestyle_tips: { type: "array", items: { type: "string" } },
    follow_up_question: { type: "string" },
  },
};

let client = null;
let authFailed = false;
export function markAuthFailed() { authFailed = true; }
function hasCredentials() {
  const e = process.env;
  if (e.ANTHROPIC_API_KEY || e.ANTHROPIC_AUTH_TOKEN || e.ANTHROPIC_PROFILE) return true;
  const home = e.HOME || e.USERPROFILE || "";
  return home ? existsSync(path.join(e.XDG_CONFIG_HOME || path.join(home, ".config"), "anthropic")) : false;
}
export function aiAvailable() {
  if (process.env.MOSSY_OFFLINE === "1" || authFailed || !hasCredentials()) return false;
  if (!client) {
    try {
      client = new Anthropic();
    } catch {
      return false;
    }
  }
  return true;
}

function formatPassages(passages) {
  if (!passages.length) return "(No matching passages were found in the library.)";
  return passages
    .map((p) => `[id ${p.id}] ${p.source} › ${p.heading}\n${p.text}`)
    .join("\n\n---\n\n");
}

export async function askClaude({ question, history, passages }) {
  const messages = [];
  for (const turn of history.slice(-6)) {
    if (turn.role === "user" || turn.role === "assistant") {
      messages.push({ role: turn.role, content: String(turn.content).slice(0, 4000) });
    }
  }
  messages.push({
    role: "user",
    content: `LIBRARY PASSAGES:\n\n${formatPassages(passages)}\n\n===\n\nVISITOR'S MESSAGE:\n${question}`,
  });

  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM,
    output_config: { effort: EFFORT, format: { type: "json_schema", schema: SCHEMA } },
    messages,
  });

  if (response.stop_reason === "refusal") {
    throw Object.assign(new Error("The herbalist couldn't answer that one."), { status: 422 });
  }
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return JSON.parse(text);
}

// Offline answer: no AI, just the most relevant passages, grouped by section.
export function libraryOnlyAnswer({ passages }) {
  if (!passages.length) {
    return {
      urgent: false,
      urgent_reason: "",
      answer:
        "I couldn't find anything about that in the library yet. Try describing it another way, " +
        "for example the main symptom (\"dry cough\", \"can't sleep\", \"minor burn\").",
      remedies: [], alternatives: [], lifestyle_tips: [], follow_up_question: "",
    };
  }
  const seen = new Set();
  const best = passages[0].score;
  const top = passages.filter((p) => p.score >= best * 0.4 && !seen.has(p.heading) && seen.add(p.heading));
  const [main, ...rest] = top;
  const field = (text, label) => {
    const m = text.match(new RegExp(`${label}:\\s*([^\\n]+)`, "i"));
    return m ? m[1].trim() : "";
  };
  const pick = (p) => ({
    name: p.heading,
    how_to_use: field(p.text, "How to use") || p.text.slice(0, 280) + (p.text.length > 280 ? "…" : ""),
    why: field(p.text, "Traditionally used for") || field(p.text, "Why it helps"),
    cautions: field(p.text, "Cautions") || "Check with a doctor or pharmacist before use.",
    sources: [p.id],
  });
  return {
    urgent: false,
    urgent_reason: "",
    answer:
      "The AI herbalist is resting right now, so here are the library entries that best match what you described.",
    remedies: [main, ...rest.slice(0, 1)].map(pick),
    alternatives: rest.slice(1, 4).map((p) => ({ name: p.heading, note: field(p.text, "Traditionally used for") || p.source })),
    lifestyle_tips: [],
    follow_up_question: "",
  };
}
