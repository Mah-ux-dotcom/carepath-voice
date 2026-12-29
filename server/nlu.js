// @ts-check
// Understanding the caller: where they are and what they need.
// Rules first (fast, free, predictable). If they find no place and a language model is
// configured, the model is asked to pull out the place and need as JSON. The model never
// supplies facts: its place name still has to match the official facility list.

const NEEDS = [
  ["hospital", /\b(hospital|surgery|operation|accident|broken|fracture|injur|wound|very sick|serious|x-?ray|admit)/i],
  ["mother_child", /\b(pregnan|antenatal|ante-natal|labou?r|deliver|midwife|baby|babies|newborn|infant|child|children|pikin|vaccin|immuni[sz]|under.?five|breastfeed)/i],
];

/** Guess the need from the caller's words. */
export function needFrom(text) {
  for (const [need, re] of NEEDS) if (re.test(text)) return need;
  return null;
}

/**
 * @param {string} text
 * @param {{engine: any, llm?: null | {extract: (text: string) => Promise<{place?: string, need?: string}>}}} deps
 * @returns {Promise<{place: string | null, need: string | null, via: string}>}
 */
export async function understand(text, { engine, llm }) {
  const need = needFrom(text);
  if (engine.locate(text)) return { place: text, need, via: "rules" };
  if (llm) {
    try {
      const out = await llm.extract(text);
      const place = typeof out.place === "string" && out.place.trim() ? out.place.trim().slice(0, 60) : null;
      const llmNeed = ["hospital", "mother_child", "any"].includes(String(out.need)) ? String(out.need) : null;
      if (place && engine.locate(place)) return { place, need: need || llmNeed, via: "llm" };
      return { place: null, need: need || llmNeed, via: "llm" };
    } catch {
      // The model failed or timed out: carry on with rules only.
    }
  }
  return { place: null, need, via: "rules" };
}

/**
 * An OpenAI-compatible chat completions client for place and need extraction.
 * Set LLM_API_KEY (and optionally LLM_BASE_URL, LLM_MODEL). Times out after 4 s,
 * because a caller is waiting on the line.
 */
export function llmFromEnv(env = process.env) {
  if (!env.LLM_API_KEY) return null;
  const base = (env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = env.LLM_MODEL || "gpt-4o-mini";
  return {
    async extract(text) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      try {
        const r = await fetch(`${base}/chat/completions`, {
          method: "POST",
          signal: ctrl.signal,
          headers: { "content-type": "application/json", authorization: `Bearer ${env.LLM_API_KEY}` },
          body: JSON.stringify({
            model,
            temperature: 0,
            response_format: { type: "json_object" },
            messages: [
              { role: "system", content: "A caller in Sierra Leone is asking for a health facility. Speech-to-text may have misspelled place names. Reply only with JSON: {\"place\": the town, village, community or district they are in, spelled as it is usually written in Sierra Leone, or null; \"need\": \"hospital\" for emergencies, injuries, surgery or very sick people, \"mother_child\" for pregnancy, birth, babies, children or vaccination, otherwise \"any\"}. Do not add anything else." },
              { role: "user", content: text.slice(0, 500) },
            ],
          }),
        });
        if (!r.ok) throw new Error(`LLM HTTP ${r.status}`);
        const data = await r.json();
        return JSON.parse(data.choices?.[0]?.message?.content || "{}");
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
