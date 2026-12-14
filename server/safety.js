// Rule-based safety net. Runs on every message *before* the model, so urgent
// warnings appear even if the AI is offline or misses something.

const URGENT = [
  { re: /\b(chest (pain|pressure|tightness)|crushing pain|heart attack)\b/i,
    why: "Chest pain or pressure can be a sign of a heart attack." },
  { re: /\b(can'?t|cannot|unable to|struggling to|hard to|difficulty) breath|short(ness)? of breath|gasping|choking\b/i,
    why: "Trouble breathing needs urgent medical help." },
  { re: /\b(face|lips|tongue|throat) (is |are )?(swelling|swollen)|anaphyla|allergic reaction\b/i,
    why: "Swelling of the face, lips or throat can be a severe allergic reaction." },
  { re: /\b(stroke|face (is )?droop|slurred speech|sudden (numbness|weakness|confusion)|one side of (my|the) (body|face))\b/i,
    why: "These can be signs of a stroke. Every minute matters." },
  { re: /\b(won'?t stop bleeding|bleeding heavily|heavy bleeding|lots of blood|deep (cut|wound|gash)|spurting)\b/i,
    why: "Heavy or uncontrolled bleeding needs emergency care." },
  { re: /\b(unconscious|passed out|fainted|seizure|convulsion|unresponsive)\b/i,
    why: "Loss of consciousness or a seizure needs emergency care." },
  { re: /\b(worst headache|thunderclap headache|stiff neck.*fever|fever.*stiff neck)\b/i,
    why: "A sudden severe headache, or fever with a stiff neck, needs urgent assessment." },
  { re: /\b(overdose|poison(ed|ing)?|swallowed (bleach|chemicals?|batteries|pills))\b/i,
    why: "Possible poisoning or overdose: contact poison control or emergency services now." },
  { re: /\b(vomiting|coughing up|throwing up) blood|blood in (my )?(stool|vomit)|black (tarry )?stool\b/i,
    why: "Blood in vomit or stool needs prompt medical attention." },
  { re: /\b(baby|infant|newborn).{0,40}\bfever|fever.{0,40}\b(baby|infant|newborn)\b/i,
    why: "A fever in a young baby should be checked by a doctor promptly." },
  { re: /\b(broken bone|bone (is )?sticking out|compound fracture)\b/i,
    why: "A suspected broken bone should be seen by a medical professional." },
  { re: /\b(severe|unbearable|excruciating) (abdominal|stomach|belly) pain\b/i,
    why: "Severe abdominal pain can signal something serious, like appendicitis." },
  { re: /\bpregnan\w*.{0,60}\b(bleeding|severe pain|cramping)\b/i,
    why: "Bleeding or severe pain in pregnancy should be checked right away." },
];

const CRISIS = /\b(suicid\w*|kill (myself|me)|end (my|it all)|want to die|self[- ]?harm|hurt(ing)? myself|cutting myself)\b/i;

export function checkUrgent(text) {
  if (CRISIS.test(text)) {
    return {
      level: "crisis",
      reasons: [
        "You don't have to carry this alone. If you're thinking about ending your life or hurting yourself, " +
          "please reach out now: call or text 988 in the US, call 116 123 (Samaritans) in the UK & Ireland, " +
          "or find a local line at findahelpline.com. If you're in immediate danger, call your local emergency number.",
      ],
    };
  }
  const reasons = URGENT.filter((u) => u.re.test(text)).map((u) => u.why);
  return reasons.length ? { level: "urgent", reasons } : null;
}

export const DISCLAIMER =
  "Mossy Hollow shares traditional herbal knowledge for learning, not medical advice. " +
  "Herbs can interact with medicines and aren't always safe in pregnancy, while breastfeeding, " +
  "for children, or with health conditions. Talk to a doctor or pharmacist before trying something new, " +
  "and seek medical care for serious, worsening or lasting symptoms.";
